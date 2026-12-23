use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};

use crate::cmd_util;
use crate::offender_dict;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ManageableWakeDevice {
    pub name: String,
    pub friendly_name: String,
    pub category: String,
    pub advice: String,
    pub wake_enabled: bool,
}

fn is_empty_device_marker(line: &str) -> bool {
    let normalized = line.trim().trim_end_matches(['.', '。']);
    normalized.is_empty()
        || normalized.eq_ignore_ascii_case("none")
        || normalized == "无"
}

fn detect_permission_error(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    lower.contains("administrator")
        || lower.contains("elevat")
        || lower.contains("access is denied")
        || lower.contains("do not have permission")
        || lower.contains("permission")
        || text.contains("管理员")
        || text.contains("需要提升")
        || text.contains("拒绝访问")
        || text.contains("没有权限")
        || text.contains("权限")
}

fn parse_device_lines(output: &str) -> Vec<String> {
    let mut devices = Vec::new();
    for raw_line in output.lines() {
        let trimmed = raw_line.trim();
        if is_empty_device_marker(trimmed) {
            continue;
        }
        devices.push(trimmed.to_string());
    }
    devices
}

/// 合并 `powercfg /devicequery wake_programmable` 与 `wake_armed` 的输出：
/// - 去重（大小写不敏感键，保留首次出现的原始名称）
/// - 已启用唤醒（`wake_enabled == true`）排在前面
/// - 结合 `offender_dict::translate_offender_name` 补充中文友好名、分类和排查建议
pub fn merge_wake_device_lists(
    programmable_output: &str,
    armed_output: &str,
) -> Vec<ManageableWakeDevice> {
    let programmable = parse_device_lines(programmable_output);
    let armed = parse_device_lines(armed_output);

    let armed_keys: HashSet<String> = armed.iter().map(|s| s.to_ascii_lowercase()).collect();

    let mut seen: HashMap<String, usize> = HashMap::new();
    let mut merged: Vec<ManageableWakeDevice> = Vec::new();

    for name in programmable.into_iter().chain(armed.into_iter()) {
        let key = name.to_ascii_lowercase();
        let wake_enabled = armed_keys.contains(&key);

        if let Some(&idx) = seen.get(&key) {
            if wake_enabled {
                merged[idx].wake_enabled = true;
            }
            continue;
        }

        let translated = offender_dict::translate_offender_name(&name);
        seen.insert(key, merged.len());
        merged.push(ManageableWakeDevice {
            name,
            friendly_name: translated.friendly_name,
            category: translated.category,
            advice: translated.advice,
            wake_enabled,
        });
    }

    merged.sort_by(|a, b| {
        b.wake_enabled
            .cmp(&a.wake_enabled)
            .then_with(|| a.name.to_ascii_lowercase().cmp(&b.name.to_ascii_lowercase()))
    });

    merged
}

/// 并发查询系统中所有支持配置唤醒权限的硬件设备及当前已启用唤醒状态。
pub async fn list_manageable_wake_devices() -> Result<Vec<ManageableWakeDevice>, String> {
    let (prog_res, armed_res) = tokio::join!(
        cmd_util::run_hidden("powercfg", &["/devicequery", "wake_programmable"]),
        cmd_util::run_hidden("powercfg", &["/devicequery", "wake_armed"]),
    );

    let prog_out = prog_res?;
    if prog_out.exit_code != 0 {
        let detail = format!("{}\n{}", prog_out.stdout, prog_out.stderr);
        return Err(format!(
            "查询可管理唤醒外设失败 (code {}): {}",
            prog_out.exit_code,
            detail.trim()
        ));
    }

    let armed_out = armed_res?;
    if armed_out.exit_code != 0 {
        let detail = format!("{}\n{}", armed_out.stdout, armed_out.stderr);
        return Err(format!(
            "查询已启用唤醒外设失败 (code {}): {}",
            armed_out.exit_code,
            detail.trim()
        ));
    }

    Ok(merge_wake_device_lists(&prog_out.stdout, &armed_out.stdout))
}

/// 启用或禁用指定硬件外设唤醒计算机的权限（需要管理员权限）。
pub async fn set_device_wake_enabled(device_name: &str, enabled: bool) -> Result<(), String> {
    let trimmed = device_name.trim();
    if trimmed.is_empty() {
        return Err("设备名称不能为空。".to_string());
    }

    let flag = if enabled {
        "/deviceenablewake"
    } else {
        "/devicedisablewake"
    };

    let output = cmd_util::run_hidden("powercfg", &[flag, trimmed]).await?;
    if output.exit_code == 0 {
        return Ok(());
    }

    let combined = format!("{}\n{}", output.stdout, output.stderr);
    if detect_permission_error(&combined) {
        return Err(
            "修改外设唤醒权限需要管理员权限，请以管理员身份重启 Slumber 后重试。".to_string(),
        );
    }

    let action = if enabled { "启用" } else { "禁用" };
    let msg = combined.trim();
    if msg.is_empty() {
        Err(format!(
            "{}设备 `{}` 的唤醒权限失败 (code {})。",
            action, trimmed, output.exit_code
        ))
    } else {
        Err(format!(
            "{}设备 `{}` 的唤醒权限失败: {}",
            action, trimmed, msg
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_merge_wake_device_lists_dedup_sort_and_translate() {
        let programmable = r#"
Intel(R) Wi-Fi 6E AX211 160MHz
HID-compliant mouse (005)
Realtek PCIe GbE Family Controller
HID-compliant mouse (005)
HID Keyboard Device (003)
"#;

        let armed = r#"
Realtek PCIe GbE Family Controller
HID-compliant mouse (005)
USB Composite Device (002)
"#;

        let list = merge_wake_device_lists(programmable, armed);
        // 去重后共 5 个设备：3 个已启用 + 2 个未启用
        assert_eq!(list.len(), 5);

        // 前 3 个必须全部为已启用
        assert!(list[0].wake_enabled);
        assert!(list[1].wake_enabled);
        assert!(list[2].wake_enabled);
        // 后 2 个必须全部为未启用
        assert!(!list[3].wake_enabled);
        assert!(!list[4].wake_enabled);

        // 验证翻译结果与分类
        let mouse = list
            .iter()
            .find(|d| d.name == "HID-compliant mouse (005)")
            .expect("mouse should exist");
        assert!(mouse.wake_enabled);
        assert_eq!(mouse.category, "input");
        assert!(mouse.friendly_name.contains("鼠标"));

        let nic = list
            .iter()
            .find(|d| d.name == "Realtek PCIe GbE Family Controller")
            .expect("nic should exist");
        assert!(nic.wake_enabled);
        assert_eq!(nic.category, "network");
        assert!(nic.friendly_name.contains("有线网卡"));

        let extra_armed = list
            .iter()
            .find(|d| d.name == "USB Composite Device (002)")
            .expect("armed-only device should be preserved");
        assert!(extra_armed.wake_enabled);
        assert_eq!(extra_armed.category, "usb");

        let wifi = list
            .iter()
            .find(|d| d.name == "Intel(R) Wi-Fi 6E AX211 160MHz")
            .expect("wifi should exist");
        assert!(!wifi.wake_enabled);
        assert_eq!(wifi.category, "network");
    }

    #[test]
    fn test_merge_wake_device_lists_filters_none_markers() {
        let programmable = "\nNONE\n无。\nHID Keyboard Device\n";
        let armed = "None.\n无\n";

        let list = merge_wake_device_lists(programmable, armed);
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].name, "HID Keyboard Device");
        assert!(!list[0].wake_enabled);
    }
}
