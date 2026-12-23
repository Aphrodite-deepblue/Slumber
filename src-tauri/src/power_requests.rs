use chrono::Utc;
use serde::{Deserialize, Serialize};

use crate::cmd_util;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PowerRequestItem {
    pub category: String,
    pub entry_type: String,
    pub target: String,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PowerRequestsData {
    pub requires_elevation: bool,
    pub items: Vec<PowerRequestItem>,
    pub raw_notice: Option<String>,
    pub scanned_at_ms: i64,
}

const KNOWN_CATEGORIES: &[&str] = &[
    "DISPLAY",
    "SYSTEM",
    "AWAYMODE",
    "EXECUTION",
    "PERFBOOST",
    "ACTIVELOCKSCREEN",
];

fn is_empty_marker(line: &str) -> bool {
    let normalized = line.trim().trim_end_matches(['.', '。']);
    normalized.eq_ignore_ascii_case("none") || normalized == "无"
}

fn detect_elevation_error(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    lower.contains("administrator")
        || lower.contains("elevat")
        || lower.contains("access is denied")
        || text.contains("管理员权限")
        || text.contains("需要提升")
        || text.contains("拒绝访问")
}

/// 解析 `powercfg /requests` 的标准输出（兼容中英文 Windows）。
pub fn parse_power_requests_output(output: &str) -> Vec<PowerRequestItem> {
    let mut items: Vec<PowerRequestItem> = Vec::new();
    let mut current_category: Option<String> = None;

    for raw_line in output.lines() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }

        // 检查是否是分类标题，例如 `DISPLAY:` 或 `SYSTEM:`
        if let Some(header) = line.strip_suffix(':').or_else(|| line.strip_suffix('：')) {
            let upper = header.trim().to_ascii_uppercase();
            if KNOWN_CATEGORIES.contains(&upper.as_str()) {
                current_category = Some(upper);
                continue;
            }
        }

        let Some(ref category) = current_category else {
            continue;
        };

        if is_empty_marker(line) {
            continue;
        }

        // 条目行通常形如 `[PROCESS] \Device\HarddiskVolume3\...\app.exe` 或 `[DRIVER] ...`
        if let Some(rest) = line.strip_prefix('[') {
            if let Some(end_idx) = rest.find(']') {
                let entry_type = rest[..end_idx].trim().to_ascii_uppercase();
                let target = rest[end_idx + 1..].trim().to_string();
                items.push(PowerRequestItem {
                    category: category.clone(),
                    entry_type,
                    target,
                    reason: String::new(),
                });
                continue;
            }
        }

        // 否则视为上一条目的原因描述行
        if let Some(last) = items.last_mut() {
            if last.category == *category {
                if last.reason.is_empty() {
                    last.reason = line.to_string();
                } else {
                    last.reason.push(' ');
                    last.reason.push_str(line);
                }
            }
        }
    }

    items
}

/// 扫描当前系统活跃电源锁（需要管理员权限）。
pub async fn scan_power_requests(is_elevated: bool) -> Result<PowerRequestsData, String> {
    let scanned_at_ms = Utc::now().timestamp_millis();

    if !is_elevated {
        return Ok(PowerRequestsData {
            requires_elevation: true,
            items: Vec::new(),
            raw_notice: Some(
                "检测活跃电源锁（powercfg /requests）需要管理员权限，请以管理员身份重启 Slumber。"
                    .to_string(),
            ),
            scanned_at_ms,
        });
    }

    let output = cmd_util::run_hidden("powercfg", &["/requests"]).await?;
    let combined = format!("{}\n{}", output.stdout, output.stderr);

    if output.exit_code != 0 && detect_elevation_error(&combined) {
        return Ok(PowerRequestsData {
            requires_elevation: true,
            items: Vec::new(),
            raw_notice: Some(combined.trim().to_string()),
            scanned_at_ms,
        });
    }

    if output.exit_code != 0 {
        return Err(format!(
            "powercfg /requests 执行失败 (code {}): {}",
            output.exit_code,
            combined.trim()
        ));
    }

    let items = parse_power_requests_output(&output.stdout);
    let raw_notice = if items.is_empty() {
        Some("当前无活跃电源锁，系统可正常息屏与进入睡眠。".to_string())
    } else {
        None
    };

    Ok(PowerRequestsData {
        requires_elevation: false,
        items,
        raw_notice,
        scanned_at_ms,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_chinese_power_requests_output() {
        let sample = r#"
DISPLAY:
[PROCESS] \Device\HarddiskVolume3\Program Files\Google\Chrome\Application\chrome.exe
Video Wake Lock

SYSTEM:
[DRIVER] Realtek(R) Audio (INTELAUDIO\FUNC_01&VEN_10EC)
音频流当前正在使用。
[PROCESS] \Device\HarddiskVolume3\Windows\System32\MoUsoCoreWorker.exe
正在安装更新

AWAYMODE:
无。

EXECUTION:
无。

PERFBOOST:
无。

ACTIVELOCKSCREEN:
无。
"#;

        let items = parse_power_requests_output(sample);
        assert_eq!(items.len(), 3);

        assert_eq!(items[0].category, "DISPLAY");
        assert_eq!(items[0].entry_type, "PROCESS");
        assert!(items[0].target.ends_with("chrome.exe"));
        assert_eq!(items[0].reason, "Video Wake Lock");

        assert_eq!(items[1].category, "SYSTEM");
        assert_eq!(items[1].entry_type, "DRIVER");
        assert_eq!(items[1].reason, "音频流当前正在使用。");

        assert_eq!(items[2].category, "SYSTEM");
        assert_eq!(items[2].entry_type, "PROCESS");
        assert_eq!(items[2].reason, "正在安装更新");
    }

    #[test]
    fn test_parse_english_empty_power_requests_output() {
        let sample = r#"
DISPLAY:
None.

SYSTEM:
[SERVICE] \Device\HarddiskVolume3\Windows\System32\svchost.exe (wuauserv)
Windows Update
Background Download

AWAYMODE:
None.

EXECUTION:
None.

PERFBOOST:
[DRIVER] Legacy Kernel Caller
Power Manager

ACTIVELOCKSCREEN:
None.
"#;

        let items = parse_power_requests_output(sample);
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].category, "SYSTEM");
        assert_eq!(items[0].entry_type, "SERVICE");
        assert_eq!(items[0].reason, "Windows Update Background Download");
        assert_eq!(items[1].category, "PERFBOOST");
        assert_eq!(items[1].entry_type, "DRIVER");
        assert_eq!(items[1].target, "Legacy Kernel Caller");
        assert_eq!(items[1].reason, "Power Manager");
    }
}
