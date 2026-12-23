use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;
use tokio::process::Command;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// 外部诊断命令默认超时时间（防止 powercfg / wevtutil 在异常系统上永久挂起）。
const DEFAULT_CMD_TIMEOUT_SECS: u64 = 25;

static TEMP_FILE_SEQ: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Clone)]
pub struct CmdOutput {
    pub stdout: String,
    pub stderr: String,
    pub exit_code: i32,
}

/// 优先按 UTF-8 解码，若包含无效 UTF-8 序列则回退到 GBK（兼容中文 Windows 控制台输出）。
pub fn decode_console_bytes(bytes: &[u8]) -> String {
    if let Ok(s) = std::str::from_utf8(bytes) {
        return s.strip_prefix('\u{feff}').unwrap_or(s).to_string();
    }
    let (decoded, _, _) = encoding_rs::GBK.decode(bytes);
    decoded.into_owned()
}

/// 静默执行外部命令（隐藏控制台窗口，不闪烁黑框，带超时保护）。
pub async fn run_hidden(program: &str, args: &[&str]) -> Result<CmdOutput, String> {
    run_hidden_with_timeout(program, args, Duration::from_secs(DEFAULT_CMD_TIMEOUT_SECS)).await
}

/// 带自定义超时的隐藏窗口命令执行器，超时后自动终止子进程。
pub async fn run_hidden_with_timeout(
    program: &str,
    args: &[&str],
    timeout_dur: Duration,
) -> Result<CmdOutput, String> {
    let mut cmd = Command::new(program);
    cmd.args(args)
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true);

    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let child = cmd
        .spawn()
        .map_err(|e| format!("无法启动命令 `{}`: {}", program, e))?;

    let output = match tokio::time::timeout(timeout_dur, child.wait_with_output()).await {
        Ok(res) => res.map_err(|e| format!("执行命令 `{}` 失败: {}", program, e))?,
        Err(_) => {
            return Err(format!(
                "执行命令 `{}` 超时（超过 {} 秒）",
                program,
                timeout_dur.as_secs()
            ));
        }
    };

    let stdout = decode_console_bytes(&output.stdout);
    let stderr = decode_console_bytes(&output.stderr);
    let exit_code = output.status.code().unwrap_or(-1);

    Ok(CmdOutput {
        stdout,
        stderr,
        exit_code,
    })
}

/// 在系统临时目录下的 `Slumber` 子目录中生成并发安全的唯一临时文件路径（自动创建目录）。
pub fn temp_report_path(filename: &str) -> PathBuf {
    let dir = std::env::temp_dir().join("Slumber");
    let _ = std::fs::create_dir_all(&dir);

    let seq = TEMP_FILE_SEQ.fetch_add(1, Ordering::Relaxed);
    let pid = std::process::id();
    let unique_name = match filename.rsplit_once('.') {
        Some((stem, ext)) => format!("{}-{}-{}.{}", stem, pid, seq, ext),
        None => format!("{}-{}-{}", filename, pid, seq),
    };
    dir.join(unique_name)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_temp_report_path_unique_across_calls() {
        let p1 = temp_report_path("battery-report.xml");
        let p2 = temp_report_path("battery-report.xml");
        assert_ne!(p1, p2);
        assert!(p1.to_string_lossy().ends_with(".xml"));
        assert!(p2.to_string_lossy().ends_with(".xml"));
    }
}
