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

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PowerRequestOverride {
    pub caller_type: String,
    pub target: String,
    pub request_types: Vec<String>,
}

const KNOWN_CATEGORIES: &[&str] = &[
    "DISPLAY",
    "SYSTEM",
    "AWAYMODE",
    "EXECUTION",
    "PERFBOOST",
    "ACTIVELOCKSCREEN",
];

const OVERRIDE_REQUEST_TYPES: &[&str] = &["DISPLAY", "SYSTEM", "AWAYMODE"];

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

fn normalize_caller_type(raw: &str) -> Option<&'static str> {
    let trimmed = raw.trim();
    let upper = trimmed.to_ascii_uppercase();
    match upper.as_str() {
        "PROCESS" => Some("PROCESS"),
        "DRIVER" => Some("DRIVER"),
        "SERVICE" => Some("SERVICE"),
        _ => match trimmed {
            "进程" => Some("PROCESS"),
            "驱动程序" | "驱动" => Some("DRIVER"),
            "服务" => Some("SERVICE"),
            _ => None,
        },
    }
}

/// 解析 `powercfg /requestsoverride` 输出（兼容中英文 `[PROCESS]` / `[DRIVER]` / `[SERVICE]` 区块，
/// 并支持包含空格的驱动名与文件路径）。
pub fn parse_request_overrides_output(output: &str) -> Vec<PowerRequestOverride> {
    let mut overrides = Vec::new();
    let mut current_caller_type: Option<&'static str> = None;

    for raw_line in output.lines() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }

        // 检查区块头：[PROCESS] / [DRIVER] / [SERVICE]（及可能的中文本地化区块名）
        if let Some(inner) = line.strip_prefix('[').and_then(|s| s.strip_suffix(']')) {
            if let Some(caller) = normalize_caller_type(inner) {
                current_caller_type = Some(caller);
                continue;
            }
        }

        let Some(caller_type) = current_caller_type else {
            continue;
        };

        if is_empty_marker(line) {
            continue;
        }

        // 从行尾逆向剥离连续的请求类型关键字（DISPLAY / SYSTEM / AWAYMODE 等），
        // 以安全保留包含空格的目标名称（例如驱动名或含空格路径）。
        let mut remaining = line;
        let mut reversed_types: Vec<String> = Vec::new();

        loop {
            let trimmed_rem = remaining.trim_end();
            let Some((head, tail)) = trimmed_rem.rsplit_once(char::is_whitespace) else {
                break;
            };
            let upper_tail = tail.to_ascii_uppercase();
            if KNOWN_CATEGORIES.contains(&upper_tail.as_str()) {
                reversed_types.push(upper_tail);
                remaining = head;
            } else {
                break;
            }
        }

        let target = remaining.trim();
        if target.is_empty() || reversed_types.is_empty() {
            continue;
        }

        reversed_types.reverse();
        overrides.push(PowerRequestOverride {
            caller_type: caller_type.to_string(),
            target: target.to_string(),
            request_types: reversed_types,
        });
    }

    overrides
}

/// 查询当前系统已配置的电源锁忽略规则（`powercfg /requestsoverride`）。
pub async fn list_request_overrides(
    is_elevated: bool,
) -> Result<Vec<PowerRequestOverride>, String> {
    let output = cmd_util::run_hidden("powercfg", &["/requestsoverride"]).await?;
    let combined = format!("{}\n{}", output.stdout, output.stderr);

    if output.exit_code != 0 {
        if !is_elevated && detect_elevation_error(&combined) {
            return Ok(Vec::new());
        }
        if detect_elevation_error(&combined) {
            return Err(
                "查询电源锁忽略规则需要管理员权限，请以管理员身份重启 Slumber 后重试。".to_string(),
            );
        }
        return Err(format!(
            "powercfg /requestsoverride 执行失败 (code {}): {}",
            output.exit_code,
            combined.trim()
        ));
    }

    Ok(parse_request_overrides_output(&output.stdout))
}

/// 规范化忽略规则目标：当调用者为 `PROCESS` 且传入的是 `powercfg /requests`
/// 返回的 NT 设备路径（`\Device\HarddiskVolume...\app.exe`）时，提取可执行文件名以便
/// `powercfg /requestsoverride PROCESS` 正确匹配。
fn normalize_override_target(caller: &str, target: &str) -> String {
    let trimmed = target.trim();
    if caller == "PROCESS" && trimmed.to_ascii_lowercase().starts_with(r"\device\") {
        if let Some((_, file_name)) = trimmed.rsplit_once('\\') {
            if !file_name.trim().is_empty() {
                return file_name.trim().to_string();
            }
        }
    }
    trimmed.to_string()
}

/// 添加电源锁忽略规则（`powercfg /requestsoverride <TYPE> <TARGET> <REQ...>`，需要管理员权限）。
pub async fn add_request_override(
    caller_type: &str,
    target: &str,
    request_types: &[String],
) -> Result<(), String> {
    let caller = normalize_caller_type(caller_type).ok_or_else(|| {
        format!(
            "无效的调用者类型 `{}`，仅支持 PROCESS、DRIVER 或 SERVICE。",
            caller_type
        )
    })?;

    let normalized_target = normalize_override_target(caller, target);
    if normalized_target.is_empty() {
        return Err("忽略规则的目标名称不能为空。".to_string());
    }

    let mut normalized_reqs: Vec<String> = Vec::new();
    for req in request_types {
        let upper = req.trim().to_ascii_uppercase();
        if !OVERRIDE_REQUEST_TYPES.contains(&upper.as_str()) {
            return Err(format!(
                "无效的忽略请求类型 `{}`，powercfg /requestsoverride 仅支持 DISPLAY、SYSTEM 或 AWAYMODE。",
                req
            ));
        }
        if !normalized_reqs.contains(&upper) {
            normalized_reqs.push(upper);
        }
    }

    if normalized_reqs.is_empty() {
        return Err("至少需要指定一个忽略请求类型（DISPLAY / SYSTEM / AWAYMODE）。".to_string());
    }

    let mut args: Vec<&str> = Vec::with_capacity(3 + normalized_reqs.len());
    args.push("/requestsoverride");
    args.push(caller);
    args.push(normalized_target.as_str());
    for req in &normalized_reqs {
        args.push(req.as_str());
    }

    let output = cmd_util::run_hidden("powercfg", &args).await?;
    if output.exit_code == 0 {
        return Ok(());
    }

    let combined = format!("{}\n{}", output.stdout, output.stderr);
    if detect_elevation_error(&combined) {
        return Err(
            "添加电源锁忽略规则需要管理员权限，请以管理员身份重启 Slumber 后重试。".to_string(),
        );
    }

    let detail = combined.trim();
    if detail.is_empty() {
        Err(format!(
            "添加电源锁忽略规则失败 (code {})。",
            output.exit_code
        ))
    } else {
        Err(format!("添加电源锁忽略规则失败: {}", detail))
    }
}

/// 删除指定目标的电源锁忽略规则（`powercfg /requestsoverride <TYPE> <TARGET>`，需要管理员权限）。
pub async fn remove_request_override(caller_type: &str, target: &str) -> Result<(), String> {
    let caller = normalize_caller_type(caller_type).ok_or_else(|| {
        format!(
            "无效的调用者类型 `{}`，仅支持 PROCESS、DRIVER 或 SERVICE。",
            caller_type
        )
    })?;

    let normalized_target = normalize_override_target(caller, target);
    if normalized_target.is_empty() {
        return Err("忽略规则的目标名称不能为空。".to_string());
    }

    let output = cmd_util::run_hidden(
        "powercfg",
        &["/requestsoverride", caller, normalized_target.as_str()],
    )
    .await?;
    if output.exit_code == 0 {
        return Ok(());
    }

    let combined = format!("{}\n{}", output.stdout, output.stderr);
    if detect_elevation_error(&combined) {
        return Err(
            "删除电源锁忽略规则需要管理员权限，请以管理员身份重启 Slumber 后重试。".to_string(),
        );
    }

    let detail = combined.trim();
    if detail.is_empty() {
        Err(format!(
            "删除电源锁忽略规则失败 (code {})。",
            output.exit_code
        ))
    } else {
        Err(format!("删除电源锁忽略规则失败: {}", detail))
    }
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

    #[test]
    fn test_parse_request_overrides_output_mixed_sections_and_spaces() {
        let sample = r#"
[SERVICE]
wuauserv SYSTEM
Windows Audio Service DISPLAY SYSTEM

[PROCESS]
chrome.exe DISPLAY SYSTEM
\Device\HarddiskVolume3\Program Files\Google\Chrome\Application\chrome.exe DISPLAY AWAYMODE

[DRIVER]
Realtek(R) Audio (INTELAUDIO\FUNC_01&VEN_10EC) SYSTEM
Legacy Kernel Caller SYSTEM AWAYMODE
"#;

        let overrides = parse_request_overrides_output(sample);
        assert_eq!(overrides.len(), 6);

        assert_eq!(
            overrides[0],
            PowerRequestOverride {
                caller_type: "SERVICE".to_string(),
                target: "wuauserv".to_string(),
                request_types: vec!["SYSTEM".to_string()],
            }
        );
        assert_eq!(
            overrides[1],
            PowerRequestOverride {
                caller_type: "SERVICE".to_string(),
                target: "Windows Audio Service".to_string(),
                request_types: vec!["DISPLAY".to_string(), "SYSTEM".to_string()],
            }
        );
        assert_eq!(
            overrides[2],
            PowerRequestOverride {
                caller_type: "PROCESS".to_string(),
                target: "chrome.exe".to_string(),
                request_types: vec!["DISPLAY".to_string(), "SYSTEM".to_string()],
            }
        );
        assert_eq!(
            overrides[3],
            PowerRequestOverride {
                caller_type: "PROCESS".to_string(),
                target: r"\Device\HarddiskVolume3\Program Files\Google\Chrome\Application\chrome.exe"
                    .to_string(),
                request_types: vec!["DISPLAY".to_string(), "AWAYMODE".to_string()],
            }
        );
        assert_eq!(
            overrides[4],
            PowerRequestOverride {
                caller_type: "DRIVER".to_string(),
                target: r"Realtek(R) Audio (INTELAUDIO\FUNC_01&VEN_10EC)".to_string(),
                request_types: vec!["SYSTEM".to_string()],
            }
        );
        assert_eq!(
            overrides[5],
            PowerRequestOverride {
                caller_type: "DRIVER".to_string(),
                target: "Legacy Kernel Caller".to_string(),
                request_types: vec!["SYSTEM".to_string(), "AWAYMODE".to_string()],
            }
        );
    }

    #[test]
    fn test_parse_request_overrides_output_chinese_headers_and_empty() {
        let sample = r#"
[服务]
无。

[进程]
spotify.exe DISPLAY

[驱动程序]
None.
"#;

        let overrides = parse_request_overrides_output(sample);
        assert_eq!(overrides.len(), 1);
        assert_eq!(overrides[0].caller_type, "PROCESS");
        assert_eq!(overrides[0].target, "spotify.exe");
        assert_eq!(overrides[0].request_types, vec!["DISPLAY".to_string()]);
    }

    #[test]
    fn test_normalize_override_target_strips_nt_device_prefix_for_process() {
        assert_eq!(
            normalize_override_target(
                "PROCESS",
                r"\Device\HarddiskVolume3\Program Files\Google\Chrome\Application\chrome.exe"
            ),
            "chrome.exe"
        );
        assert_eq!(
            normalize_override_target("PROCESS", "chrome.exe"),
            "chrome.exe"
        );
        assert_eq!(
            normalize_override_target("DRIVER", r"Realtek(R) Audio (INTELAUDIO\FUNC_01&VEN_10EC)"),
            r"Realtek(R) Audio (INTELAUDIO\FUNC_01&VEN_10EC)"
        );
    }
}
