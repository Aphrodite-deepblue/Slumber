use std::path::PathBuf;
use tokio::process::Command;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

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

/// 静默执行外部命令（隐藏控制台窗口，不闪烁黑框）。
pub async fn run_hidden(program: &str, args: &[&str]) -> Result<CmdOutput, String> {
    let mut cmd = Command::new(program);
    cmd.args(args);

    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let output = cmd
        .output()
        .await
        .map_err(|e| format!("无法执行命令 `{}`: {}", program, e))?;

    let stdout = decode_console_bytes(&output.stdout);
    let stderr = decode_console_bytes(&output.stderr);
    let exit_code = output.status.code().unwrap_or(-1);

    Ok(CmdOutput {
        stdout,
        stderr,
        exit_code,
    })
}

/// 在系统临时目录下的 `Slumber` 子目录中生成临时报告文件路径（自动创建目录）。
pub fn temp_report_path(filename: &str) -> PathBuf {
    let dir = std::env::temp_dir().join("Slumber");
    let _ = std::fs::create_dir_all(&dir);
    dir.join(filename)
}
