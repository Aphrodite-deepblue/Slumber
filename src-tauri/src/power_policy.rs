use serde::{Deserialize, Serialize};

use crate::cmd_util;
use crate::config::{self, PolicyBackupEntry};
use crate::sleep_study;

const SUBGROUP_PROCESSOR: &str = "SUB_PROCESSOR";
const GUID_CPU_BOOST: &str = "be337238-0d82-4146-a960-4f3749d470c7";

const SUBGROUP_NONE: &str = "SUB_NONE";
const GUID_STANDBY_NETWORK: &str = "f15576e8-98b7-4186-b944-eafa664402d9";

const SUBGROUP_SLEEP: &str = "SUB_SLEEP";
const GUID_HIBERNATE_AFTER: &str = "9d7815a6-7ee4-497e-8888-515a05f02364";
const GUID_WAKE_TIMERS: &str = "bd3b718a-0680-4d9d-8ab2-e1d2b4ac806d";

const SUBGROUP_BUTTONS: &str = "SUB_BUTTONS";
const GUID_LID_ACTION: &str = "5ca83367-6e45-459f-a27b-476b1d01c936";

const BACKUP_KEY_CPU_BOOST: &str = "cpu_boost";
const BACKUP_KEY_STANDBY_NETWORK: &str = "standby_network";
const BACKUP_KEY_HIBERNATE_AFTER: &str = "hibernate_after";
const BACKUP_KEY_WAKE_TIMERS: &str = "wake_timers";
const BACKUP_KEY_LID_ACTION: &str = "lid_action";

const CPU_BOOST_LABELS: &[(u32, &str)] = &[
    (0, "已禁用"),
    (1, "已启用"),
    (2, "高性能"),
    (3, "高效率"),
    (4, "高性能高效率"),
    (5, "积极且有保障"),
    (6, "高效积极有保障"),
];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PowerSchemeInfo {
    pub guid: String,
    pub name: String,
    pub is_active: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PolicyOption {
    pub index: u32,
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CpuBoostState {
    pub ac_index: u32,
    pub dc_index: u32,
    pub ac_label: String,
    pub dc_label: String,
    pub available_modes: Vec<PolicyOption>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SleepDoctorStatus {
    pub supports_s0ix: bool,
    pub supports_hibernate: bool,
    pub standby_network_ac: Option<u32>,
    pub standby_network_dc: Option<u32>,
    pub hibernate_after_ac_secs: Option<u32>,
    pub hibernate_after_dc_secs: Option<u32>,
    pub wake_timers_ac: Option<u32>,
    pub wake_timers_dc: Option<u32>,
    pub lid_action_ac: Option<u32>,
    pub lid_action_dc: Option<u32>,
    pub has_backup: bool,
}

fn cpu_boost_label(index: u32) -> String {
    CPU_BOOST_LABELS
        .iter()
        .find(|(idx, _)| *idx == index)
        .map(|(_, label)| (*label).to_string())
        .unwrap_or_else(|| format!("模式 {}", index))
}

fn cpu_boost_options() -> Vec<PolicyOption> {
    CPU_BOOST_LABELS
        .iter()
        .map(|(index, label)| PolicyOption {
            index: *index,
            label: (*label).to_string(),
        })
        .collect()
}

fn detect_permission_error(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    lower.contains("administrator")
        || lower.contains("elevat")
        || lower.contains("access is denied")
        || lower.contains("permission")
        || text.contains("管理员")
        || text.contains("需要提升")
        || text.contains("拒绝访问")
        || text.contains("没有权限")
        || text.contains("权限")
}

/// 校验标准 GUID 格式：`8-4-4-4-12` 十六进制字符。
pub fn is_valid_guid(s: &str) -> bool {
    let bytes = s.as_bytes();
    if bytes.len() != 36 {
        return false;
    }
    for (i, &b) in bytes.iter().enumerate() {
        match i {
            8 | 13 | 18 | 23 => {
                if b != b'-' {
                    return false;
                }
            }
            _ => {
                if !b.is_ascii_hexdigit() {
                    return false;
                }
            }
        }
    }
    true
}

/// 在一行文本中查找第一个合法 GUID 片段及其起止字节偏移。
fn find_guid_in_line(line: &str) -> Option<(usize, usize, String)> {
    let bytes = line.as_bytes();
    if bytes.len() < 36 {
        return None;
    }
    for start in 0..=(bytes.len() - 36) {
        if !line.is_char_boundary(start) || !line.is_char_boundary(start + 36) {
            continue;
        }
        let candidate = &line[start..start + 36];
        if is_valid_guid(candidate) {
            return Some((start, start + 36, candidate.to_ascii_lowercase()));
        }
    }
    None
}

/// 解析 `powercfg /l` 输出（跨中英文 Windows）。
pub fn parse_power_schemes_output(output: &str) -> Vec<PowerSchemeInfo> {
    let mut schemes = Vec::new();

    for raw_line in output.lines() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }

        let Some((_, end, guid)) = find_guid_in_line(line) else {
            continue;
        };

        let mut rest = line[end..].trim();
        let is_active = if let Some(without_star) = rest.strip_suffix('*') {
            rest = without_star.trim();
            true
        } else {
            false
        };

        let name = if let Some(inner) = rest.strip_prefix('(').and_then(|s| s.strip_suffix(')')) {
            inner.trim().to_string()
        } else if let Some(inner) = rest
            .strip_prefix('（')
            .and_then(|s| s.strip_suffix('）'))
        {
            inner.trim().to_string()
        } else {
            rest.to_string()
        };

        let final_name = if name.is_empty() { guid.clone() } else { name };

        schemes.push(PowerSchemeInfo {
            guid,
            name: final_name,
            is_active,
        });
    }

    schemes
}

/// 提取行尾的 `0x[0-9a-fA-F]+` 十六进制数值。
fn extract_trailing_hex_u32(line: &str) -> Option<u32> {
    let trimmed = line.trim();
    let token = trimmed.split_whitespace().last()?;
    let hex_digits = token
        .strip_prefix("0x")
        .or_else(|| token.strip_prefix("0X"))?;
    if hex_digits.is_empty() || !hex_digits.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    u32::from_str_radix(hex_digits, 16).ok()
}

/// 解析 `powercfg /qh SCHEME_CURRENT <subgroup> <guid>` 的 AC/DC 两个当前设置值。
///
/// 跨中英文与多语言兼容策略：
/// 1. 优先识别中英文 AC / DC 标签行尾的 `0x...` 十六进制值；
/// 2. 若系统为其他语言，则回退取输出中**最后两个**以 `0x...` 结尾的值（避开前面可能出现的 min/max/increment 范围行）。
pub fn parse_powercfg_qh_values(output: &str) -> Result<(u32, u32), String> {
    let mut labeled_ac: Option<u32> = None;
    let mut labeled_dc: Option<u32> = None;
    let mut all_trailing_hex: Vec<u32> = Vec::new();

    for raw_line in output.lines() {
        let trimmed = raw_line.trim();
        let Some(val) = extract_trailing_hex_u32(trimmed) else {
            continue;
        };

        all_trailing_hex.push(val);

        let lower = trimmed.to_ascii_lowercase();
        if lower.contains("current ac power setting index")
            || trimmed.contains("当前交流电源设置索引")
        {
            labeled_ac = Some(val);
        } else if lower.contains("current dc power setting index")
            || trimmed.contains("当前直流电源设置索引")
        {
            labeled_dc = Some(val);
        }
    }

    if let (Some(ac), Some(dc)) = (labeled_ac, labeled_dc) {
        return Ok((ac, dc));
    }

    if all_trailing_hex.len() >= 2 {
        let len = all_trailing_hex.len();
        return Ok((all_trailing_hex[len - 2], all_trailing_hex[len - 1]));
    }

    Err("无法从 powercfg /qh 输出中解析当前 AC/DC 电源策略值。".to_string())
}

async fn query_policy_values(subgroup: &str, setting: &str) -> Result<(u32, u32), String> {
    let output = cmd_util::run_hidden(
        "powercfg",
        &["/qh", "SCHEME_CURRENT", subgroup, setting],
    )
    .await?;

    if output.exit_code != 0 {
        let combined = format!("{}\n{}", output.stdout, output.stderr);
        return Err(format!(
            "读取电源策略 ({}/{}) 失败 (code {}): {}",
            subgroup,
            setting,
            output.exit_code,
            combined.trim()
        ));
    }

    parse_powercfg_qh_values(&output.stdout)
}

async fn run_powercfg_write(args: &[&str], action_desc: &str) -> Result<(), String> {
    let output = cmd_util::run_hidden("powercfg", args).await?;
    if output.exit_code == 0 {
        return Ok(());
    }

    let combined = format!("{}\n{}", output.stdout, output.stderr);
    if detect_permission_error(&combined) {
        return Err(format!(
            "{}需要管理员权限，请以管理员身份重启 Slumber 后重试。",
            action_desc
        ));
    }

    let detail = combined.trim();
    if detail.is_empty() {
        Err(format!("{}失败 (code {})。", action_desc, output.exit_code))
    } else {
        Err(format!("{}失败: {}", action_desc, detail))
    }
}

async fn activate_current_scheme() -> Result<(), String> {
    run_powercfg_write(&["/setactive", "SCHEME_CURRENT"], "应用当前电源方案设置").await
}

/// 写入单个电源策略项（自动先备份原值，写完后立即激活生效）。
async fn write_policy_with_backup(
    backup_key: &str,
    subgroup: &str,
    setting: &str,
    ac_value: Option<u32>,
    dc_value: Option<u32>,
    activate_immediately: bool,
) -> Result<(), String> {
    if ac_value.is_none() && dc_value.is_none() {
        return Ok(());
    }

    // 写入前自动备份原始 AC/DC 值（仅首次生效）
    if let Ok((cur_ac, cur_dc)) = query_policy_values(subgroup, setting).await {
        config::save_policy_backup_if_absent(
            backup_key,
            PolicyBackupEntry {
                subgroup: subgroup.to_string(),
                setting: setting.to_string(),
                ac_value: cur_ac,
                dc_value: cur_dc,
            },
        )?;
    }

    if let Some(ac) = ac_value {
        let ac_str = ac.to_string();
        run_powercfg_write(
            &[
                "/setacvalueindex",
                "SCHEME_CURRENT",
                subgroup,
                setting,
                &ac_str,
            ],
            "修改交流(AC)电源策略",
        )
        .await?;
    }

    if let Some(dc) = dc_value {
        let dc_str = dc.to_string();
        run_powercfg_write(
            &[
                "/setdcvalueindex",
                "SCHEME_CURRENT",
                subgroup,
                setting,
                &dc_str,
            ],
            "修改直流(DC)电源策略",
        )
        .await?;
    }

    if activate_immediately {
        activate_current_scheme().await?;
    }

    Ok(())
}

/// 列出系统全部电源方案。
pub async fn list_power_schemes() -> Result<Vec<PowerSchemeInfo>, String> {
    let output = cmd_util::run_hidden("powercfg", &["/l"]).await?;
    if output.exit_code != 0 {
        let combined = format!("{}\n{}", output.stdout, output.stderr);
        return Err(format!(
            "获取电源方案列表失败 (code {}): {}",
            output.exit_code,
            combined.trim()
        ));
    }

    Ok(parse_power_schemes_output(&output.stdout))
}

/// 切换当前激活的电源方案（免提权）。
pub async fn set_active_power_scheme(guid: &str) -> Result<(), String> {
    let trimmed = guid.trim();
    if !is_valid_guid(trimmed) {
        return Err(format!("无效的电源方案 GUID: {}", trimmed));
    }

    run_powercfg_write(&["/setactive", trimmed], "切换电源方案").await?;
    crate::battery::invalidate_power_scheme_cache();
    Ok(())
}

/// 查询当前电源方案下的 CPU 睿频模式（`PERFBOOSTMODE`）。
pub async fn get_cpu_boost_state() -> Result<CpuBoostState, String> {
    let (ac_index, dc_index) = query_policy_values(SUBGROUP_PROCESSOR, GUID_CPU_BOOST).await?;
    Ok(CpuBoostState {
        ac_index,
        dc_index,
        ac_label: cpu_boost_label(ac_index),
        dc_label: cpu_boost_label(dc_index),
        available_modes: cpu_boost_options(),
    })
}

/// 修改当前电源方案的 CPU 睿频模式（自动备份原值并立即生效）。
pub async fn set_cpu_boost_mode(
    ac_index: Option<u32>,
    dc_index: Option<u32>,
) -> Result<CpuBoostState, String> {
    if let Some(ac) = ac_index {
        if ac > 6 {
            return Err(format!("无效的交流 CPU 睿频挡位: {}（有效范围 0~6）", ac));
        }
    }
    if let Some(dc) = dc_index {
        if dc > 6 {
            return Err(format!("无效的直流 CPU 睿频挡位: {}（有效范围 0~6）", dc));
        }
    }

    write_policy_with_backup(
        BACKUP_KEY_CPU_BOOST,
        SUBGROUP_PROCESSOR,
        GUID_CPU_BOOST,
        ac_index,
        dc_index,
        true,
    )
    .await?;

    get_cpu_boost_state().await
}

/// 获取「睡眠医生」诊断状态：睡眠能力 + 4 项治本策略当前 AC/DC 值 + 是否存在原始备份。
pub async fn get_sleep_doctor_status() -> Result<SleepDoctorStatus, String> {
    let (caps, standby_net, hibernate_after, wake_timers, lid_action) = tokio::join!(
        sleep_study::detect_sleep_capabilities(),
        query_policy_values(SUBGROUP_NONE, GUID_STANDBY_NETWORK),
        query_policy_values(SUBGROUP_SLEEP, GUID_HIBERNATE_AFTER),
        query_policy_values(SUBGROUP_SLEEP, GUID_WAKE_TIMERS),
        query_policy_values(SUBGROUP_BUTTONS, GUID_LID_ACTION),
    );

    let (standby_network_ac, standby_network_dc) = match standby_net {
        Ok((ac, dc)) => (Some(ac), Some(dc)),
        Err(_) => (None, None),
    };
    let (hibernate_after_ac_secs, hibernate_after_dc_secs) = match hibernate_after {
        Ok((ac, dc)) => (Some(ac), Some(dc)),
        Err(_) => (None, None),
    };
    let (wake_timers_ac, wake_timers_dc) = match wake_timers {
        Ok((ac, dc)) => (Some(ac), Some(dc)),
        Err(_) => (None, None),
    };
    let (lid_action_ac, lid_action_dc) = match lid_action {
        Ok((ac, dc)) => (Some(ac), Some(dc)),
        Err(_) => (None, None),
    };

    let has_backup = !config::load_policy_backups().is_empty();

    Ok(SleepDoctorStatus {
        supports_s0ix: caps.supports_s0ix,
        supports_hibernate: caps.supports_hibernate,
        standby_network_ac,
        standby_network_dc,
        hibernate_after_ac_secs,
        hibernate_after_dc_secs,
        wake_timers_ac,
        wake_timers_dc,
        lid_action_ac,
        lid_action_dc,
        has_backup,
    })
}

/// 修改「睡眠医生」单项策略（`standby_network` | `hibernate_after` | `wake_timers` | `lid_action`）。
pub async fn update_sleep_policy(
    policy_key: &str,
    ac_value: Option<u32>,
    dc_value: Option<u32>,
) -> Result<SleepDoctorStatus, String> {
    let (backup_key, subgroup, setting, max_valid) = match policy_key {
        "standby_network" => (
            BACKUP_KEY_STANDBY_NETWORK,
            SUBGROUP_NONE,
            GUID_STANDBY_NETWORK,
            Some(2u32),
        ),
        "hibernate_after" => (
            BACKUP_KEY_HIBERNATE_AFTER,
            SUBGROUP_SLEEP,
            GUID_HIBERNATE_AFTER,
            None,
        ),
        "wake_timers" => (
            BACKUP_KEY_WAKE_TIMERS,
            SUBGROUP_SLEEP,
            GUID_WAKE_TIMERS,
            Some(2u32),
        ),
        "lid_action" => (
            BACKUP_KEY_LID_ACTION,
            SUBGROUP_BUTTONS,
            GUID_LID_ACTION,
            Some(3u32),
        ),
        other => {
            return Err(format!(
                "不支持的睡眠策略标识 `{}`，仅支持 standby_network / hibernate_after / wake_timers / lid_action。",
                other
            ));
        }
    };

    if let Some(max_val) = max_valid {
        if let Some(ac) = ac_value {
            if ac > max_val {
                return Err(format!(
                    "策略 `{}` 的交流值 {} 超出合法范围 (0~{})。",
                    policy_key, ac, max_val
                ));
            }
        }
        if let Some(dc) = dc_value {
            if dc > max_val {
                return Err(format!(
                    "策略 `{}` 的直流值 {} 超出合法范围 (0~{})。",
                    policy_key, dc, max_val
                ));
            }
        }
    }

    write_policy_with_backup(backup_key, subgroup, setting, ac_value, dc_value, true).await?;

    get_sleep_doctor_status().await
}

/// 启用或关闭 Windows 休眠功能（`powercfg /h on|off`，需要管理员权限）。
pub async fn set_hibernate_enabled(enabled: bool) -> Result<SleepDoctorStatus, String> {
    let arg = if enabled { "on" } else { "off" };
    let desc = if enabled { "启用系统休眠" } else { "关闭系统休眠" };
    run_powercfg_write(&["/h", arg], desc).await?;
    get_sleep_doctor_status().await
}

/// 一键应用「防背包发烫」睡眠医生最佳实践：
/// - 直流（DC）禁用待机网络连接（0）
/// - 直流（DC）禁用唤醒定时器（0）
/// - 若系统支持休眠，将直流（DC）睡眠后自动转休眠设为 1800 秒（30 分钟）
pub async fn apply_sleep_doctor_preset() -> Result<SleepDoctorStatus, String> {
    let caps = sleep_study::detect_sleep_capabilities().await;

    // 1. 直流禁用待机联网
    write_policy_with_backup(
        BACKUP_KEY_STANDBY_NETWORK,
        SUBGROUP_NONE,
        GUID_STANDBY_NETWORK,
        None,
        Some(0),
        false,
    )
    .await?;

    // 2. 直流禁用唤醒定时器
    write_policy_with_backup(
        BACKUP_KEY_WAKE_TIMERS,
        SUBGROUP_SLEEP,
        GUID_WAKE_TIMERS,
        None,
        Some(0),
        false,
    )
    .await?;

    // 3. 若支持休眠，设置直流睡眠 30 分钟后自动转休眠
    if caps.supports_hibernate {
        write_policy_with_backup(
            BACKUP_KEY_HIBERNATE_AFTER,
            SUBGROUP_SLEEP,
            GUID_HIBERNATE_AFTER,
            None,
            Some(1800),
            false,
        )
        .await?;
    }

    activate_current_scheme().await?;

    get_sleep_doctor_status().await
}

/// 一键无损恢复 `policy_backup.json` 中记录的全部修改前原始 AC/DC 策略值。
pub async fn restore_policy_backup() -> Result<SleepDoctorStatus, String> {
    let backups = config::load_policy_backups();
    if backups.is_empty() {
        return get_sleep_doctor_status().await;
    }

    for (_, entry) in backups {
        let ac_str = entry.ac_value.to_string();
        run_powercfg_write(
            &[
                "/setacvalueindex",
                "SCHEME_CURRENT",
                &entry.subgroup,
                &entry.setting,
                &ac_str,
            ],
            "恢复交流(AC)原始电源策略",
        )
        .await?;

        let dc_str = entry.dc_value.to_string();
        run_powercfg_write(
            &[
                "/setdcvalueindex",
                "SCHEME_CURRENT",
                &entry.subgroup,
                &entry.setting,
                &dc_str,
            ],
            "恢复直流(DC)原始电源策略",
        )
        .await?;
    }

    activate_current_scheme().await?;
    config::clear_policy_backups()?;

    get_sleep_doctor_status().await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_power_schemes_chinese_and_english() {
        let zh_sample = r#"
现有电源使用方案 (* Active)
-----------------------------------
电源方案 GUID: 16edbccd-dee9-4ec4-ace5-2f0b5f2a8975  (安静模式)
电源方案 GUID: 381b4222-f694-41f0-9685-ff5bb260df2e  (平衡)
电源方案 GUID: 85d583c5-cf2e-4197-80fd-3789a227a72c  (均衡模式) *
"#;

        let zh = parse_power_schemes_output(zh_sample);
        assert_eq!(zh.len(), 3);
        assert_eq!(zh[0].guid, "16edbccd-dee9-4ec4-ace5-2f0b5f2a8975");
        assert_eq!(zh[0].name, "安静模式");
        assert!(!zh[0].is_active);
        assert_eq!(zh[2].guid, "85d583c5-cf2e-4197-80fd-3789a227a72c");
        assert_eq!(zh[2].name, "均衡模式");
        assert!(zh[2].is_active);

        let en_sample = r#"
Existing Power Schemes (* Active)
-----------------------------------
Power Scheme GUID: 381b4222-f694-41f0-9685-ff5bb260df2e  (Balanced (Custom)) *
Power Scheme GUID: 8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c  (High performance)
"#;

        let en = parse_power_schemes_output(en_sample);
        assert_eq!(en.len(), 2);
        assert_eq!(en[0].guid, "381b4222-f694-41f0-9685-ff5bb260df2e");
        assert_eq!(en[0].name, "Balanced (Custom)");
        assert!(en[0].is_active);
        assert_eq!(en[1].name, "High performance");
        assert!(!en[1].is_active);
    }

    #[test]
    fn test_parse_powercfg_qh_enum_setting_zh_and_en() {
        let zh_boost = r#"
电源方案 GUID: 85d583c5-cf2e-4197-80fd-3789a227a72c  (均衡模式)
  子组 GUID: 54533251-82be-4824-96c1-47b60b740d00  (处理器电源管理)
    GUID 别名: SUB_PROCESSOR
    电源设置 GUID: be337238-0d82-4146-a960-4f3749d470c7  (处理器性能提升模式)
      GUID 别名: PERFBOOSTMODE
      可能的设置索引: 000
      可能的设置友好名称: 已禁用
      可能的设置索引: 002
      可能的设置友好名称: 高性能
    当前交流电源设置索引: 0x00000002
    当前直流电源设置索引: 0x00000000
"#;
        assert_eq!(parse_powercfg_qh_values(zh_boost).unwrap(), (2, 0));

        let en_net = r#"
Power Scheme GUID: 381b4222-f694-41f0-9685-ff5bb260df2e  (Balanced)
  Subgroup GUID: fea3413e-7e05-4911-9a71-700331f1c294  (No Subgroup)
    Power Setting GUID: f15576e8-98b7-4186-b944-eafa664402d9  (Network connectivity in Standby)
      Possible Setting Index: 000
      Possible Setting Friendly Name: Disable
    Current AC Power Setting Index: 0x00000001
    Current DC Power Setting Index: 0x00000002
"#;
        assert_eq!(parse_powercfg_qh_values(en_net).unwrap(), (1, 2));
    }

    #[test]
    fn test_parse_powercfg_qh_range_setting_ignores_min_max_increment() {
        // 范围型设置（如在此时间后休眠）包含 min/max/increment 三行 0x 数值
        let zh_hib = r#"
电源方案 GUID: 85d583c5-cf2e-4197-80fd-3789a227a72c  (均衡模式)
  子组 GUID: 238c9fa8-0aad-41ed-83f4-97be242c8f20  (睡眠)
    GUID 别名: SUB_SLEEP
    电源设置 GUID: 9d7815a6-7ee4-497e-8888-515a05f02364  (在此时间后休眠)
      GUID 别名: HIBERNATEIDLE
      最小可能的设置: 0x00000000
      最大可能的设置: 0xffffffff
      可能的设置增量: 0x00000001
      可能的设置单位: 秒
    当前交流电源设置索引: 0x00000e10
    当前直流电源设置索引: 0x000005dc
"#;
        assert_eq!(parse_powercfg_qh_values(zh_hib).unwrap(), (3600, 1500));

        // 模拟其他语种（如日文/德文）无中英文关键词时，依然精准取最后两个 0x 值
        let other_locale = r#"
      Minimaler Wert: 0x00000000
      Maximaler Wert: 0xffffffff
      Schrittweite: 0x00000001
    Aktueller Netzbetrieb-Einstellungsindex: 0x00000708
    Aktueller Gleichstrom-Einstellungsindex: 0x00000384
"#;
        assert_eq!(parse_powercfg_qh_values(other_locale).unwrap(), (1800, 900));
    }

    #[test]
    fn test_is_valid_guid() {
        assert!(is_valid_guid("381b4222-f694-41f0-9685-ff5bb260df2e"));
        assert!(is_valid_guid("BE337238-0D82-4146-A960-4F3749D470C7"));
        assert!(!is_valid_guid("not-a-guid"));
        assert!(!is_valid_guid("381b4222-f694-41f0-9685-ff5bb260df2z"));
        assert!(!is_valid_guid("381b4222-f694-41f0-9685-ff5bb260df2e && calc"));
    }
}
