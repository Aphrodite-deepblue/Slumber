use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use serde::{Deserialize, Serialize};

/// 自动化省电、托盘行为与异常告警配置（持久化至 `%APPDATA%\Slumber\config.json`）。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct AutomationConfig {
    pub auto_refresh_enabled: bool,
    pub ac_refresh_hz: u32,
    pub dc_refresh_hz: u32,
    pub skip_refresh_in_fullscreen: bool,
    pub auto_scheme_enabled: bool,
    pub ac_scheme_guid: Option<String>,
    pub dc_scheme_guid: Option<String>,
    pub close_to_tray: bool,
    pub start_minimized: bool,
    pub sleep_drain_alert_enabled: bool,
    pub sleep_drain_alert_threshold_pct_per_hr: f64,
    pub charger_underpower_alert_enabled: bool,
}

impl Default for AutomationConfig {
    fn default() -> Self {
        Self {
            auto_refresh_enabled: false,
            ac_refresh_hz: 0,
            dc_refresh_hz: 60,
            skip_refresh_in_fullscreen: true,
            auto_scheme_enabled: false,
            ac_scheme_guid: None,
            dc_scheme_guid: None,
            close_to_tray: true,
            start_minimized: false,
            sleep_drain_alert_enabled: true,
            sleep_drain_alert_threshold_pct_per_hr: 3.0,
            charger_underpower_alert_enabled: true,
        }
    }
}

/// 修改系统电源策略前记录的原始 AC/DC 值快照（持久化至 `%APPDATA%\Slumber\policy_backup.json`）。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PolicyBackupEntry {
    pub subgroup: String,
    pub setting: String,
    pub ac_value: u32,
    pub dc_value: u32,
}

static CONFIG_IO_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
static BACKUP_IO_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

fn config_lock() -> &'static Mutex<()> {
    CONFIG_IO_LOCK.get_or_init(|| Mutex::new(()))
}

fn backup_lock() -> &'static Mutex<()> {
    BACKUP_IO_LOCK.get_or_init(|| Mutex::new(()))
}

/// 获取 Slumber 配置目录：`%APPDATA%\Slumber`。
fn app_data_dir() -> PathBuf {
    if let Some(appdata) = std::env::var_os("APPDATA") {
        if !appdata.is_empty() {
            return PathBuf::from(appdata).join("Slumber");
        }
    }
    if let Some(profile) = std::env::var_os("USERPROFILE") {
        if !profile.is_empty() {
            return PathBuf::from(profile)
                .join("AppData")
                .join("Roaming")
                .join("Slumber");
        }
    }
    std::env::temp_dir().join("Slumber")
}

fn config_file_path() -> PathBuf {
    app_data_dir().join("config.json")
}

fn policy_backup_file_path() -> PathBuf {
    app_data_dir().join("policy_backup.json")
}

fn write_json_atomically<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("无法创建配置目录 `{}`: {}", parent.display(), e))?;
    }

    let content = serde_json::to_string_pretty(value)
        .map_err(|e| format!("序列化 JSON 失败: {}", e))?;

    let tmp_path = path.with_extension("json.tmp");
    if std::fs::write(&tmp_path, content.as_bytes()).is_ok() {
        if std::fs::rename(&tmp_path, path).is_ok() {
            return Ok(());
        }
        let _ = std::fs::remove_file(&tmp_path);
    }

    std::fs::write(path, content.as_bytes())
        .map_err(|e| format!("写入文件 `{}` 失败: {}", path.display(), e))
}

fn load_config_from_path(path: &Path) -> AutomationConfig {
    let Ok(raw) = std::fs::read_to_string(path) else {
        return AutomationConfig::default();
    };
    serde_json::from_str::<AutomationConfig>(&raw).unwrap_or_default()
}

fn save_config_to_path(path: &Path, cfg: &AutomationConfig) -> Result<(), String> {
    write_json_atomically(path, cfg)
}

fn load_policy_backups_from_path(path: &Path) -> HashMap<String, PolicyBackupEntry> {
    let Ok(raw) = std::fs::read_to_string(path) else {
        return HashMap::new();
    };
    serde_json::from_str::<HashMap<String, PolicyBackupEntry>>(&raw).unwrap_or_default()
}

fn save_policy_backup_if_absent_at_path(
    path: &Path,
    key: &str,
    entry: PolicyBackupEntry,
) -> Result<(), String> {
    let trimmed_key = key.trim();
    if trimmed_key.is_empty() {
        return Err("策略备份键名不能为空".to_string());
    }

    let mut backups = load_policy_backups_from_path(path);
    if backups.contains_key(trimmed_key) {
        return Ok(());
    }

    backups.insert(trimmed_key.to_string(), entry);
    write_json_atomically(path, &backups)
}

fn clear_policy_backups_at_path(path: &Path) -> Result<(), String> {
    if !path.exists() {
        return Ok(());
    }
    std::fs::remove_file(path)
        .map_err(|e| format!("清除策略备份文件 `{}` 失败: {}", path.display(), e))
}

/// 加载自动化配置；若文件不存在或损坏则回退为默认配置。
pub fn load_config() -> AutomationConfig {
    let _guard = config_lock().lock().unwrap_or_else(|e| e.into_inner());
    load_config_from_path(&config_file_path())
}

/// 持久化自动化配置至 `%APPDATA%\Slumber\config.json`（自动创建目录）。
pub fn save_config(cfg: &AutomationConfig) -> Result<(), String> {
    let _guard = config_lock().lock().unwrap_or_else(|e| e.into_inner());
    save_config_to_path(&config_file_path(), cfg)
}

/// 读取已保存的系统电源策略原始快照。
pub fn load_policy_backups() -> HashMap<String, PolicyBackupEntry> {
    let _guard = backup_lock().lock().unwrap_or_else(|e| e.into_inner());
    load_policy_backups_from_path(&policy_backup_file_path())
}

/// 若 `key` 尚未备份过，则将原始策略值写入 `%APPDATA%\Slumber\policy_backup.json`；
/// 若已存在备份则保留首次记录，确保多次修改后仍能还原至最初状态。
pub fn save_policy_backup_if_absent(key: &str, entry: PolicyBackupEntry) -> Result<(), String> {
    let _guard = backup_lock().lock().unwrap_or_else(|e| e.into_inner());
    save_policy_backup_if_absent_at_path(&policy_backup_file_path(), key, entry)
}

/// 清除全部系统电源策略原始快照（在成功一键还原后调用）。
pub fn clear_policy_backups() -> Result<(), String> {
    let _guard = backup_lock().lock().unwrap_or_else(|e| e.into_inner());
    clear_policy_backups_at_path(&policy_backup_file_path())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    static TEST_DIR_SEQ: AtomicU64 = AtomicU64::new(1);

    fn temp_test_dir(tag: &str) -> PathBuf {
        let seq = TEST_DIR_SEQ.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!(
            "slumber-config-test-{}-{}-{}",
            tag,
            std::process::id(),
            seq
        ));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn test_automation_config_defaults() {
        let cfg = AutomationConfig::default();
        assert!(!cfg.auto_refresh_enabled);
        assert_eq!(cfg.ac_refresh_hz, 0);
        assert_eq!(cfg.dc_refresh_hz, 60);
        assert!(cfg.skip_refresh_in_fullscreen);
        assert!(!cfg.auto_scheme_enabled);
        assert_eq!(cfg.ac_scheme_guid, None);
        assert_eq!(cfg.dc_scheme_guid, None);
        assert!(cfg.close_to_tray);
        assert!(!cfg.start_minimized);
        assert!(cfg.sleep_drain_alert_enabled);
        assert!((cfg.sleep_drain_alert_threshold_pct_per_hr - 3.0).abs() < f64::EPSILON);
        assert!(cfg.charger_underpower_alert_enabled);
    }

    #[test]
    fn test_config_roundtrip_and_partial_json_fallback() {
        let dir = temp_test_dir("cfg");
        let path = dir.join("nested").join("config.json");

        // 不存在时返回默认值
        assert_eq!(load_config_from_path(&path), AutomationConfig::default());

        let custom = AutomationConfig {
            auto_refresh_enabled: true,
            ac_refresh_hz: 180,
            dc_refresh_hz: 60,
            skip_refresh_in_fullscreen: false,
            auto_scheme_enabled: true,
            ac_scheme_guid: Some("85d583c5-cf2e-4197-80fd-3789a227a72c".to_string()),
            dc_scheme_guid: Some("16edbccd-dee9-4ec4-ace5-2f0b5f2a8975".to_string()),
            close_to_tray: false,
            start_minimized: true,
            sleep_drain_alert_enabled: true,
            sleep_drain_alert_threshold_pct_per_hr: 4.5,
            charger_underpower_alert_enabled: false,
        };

        save_config_to_path(&path, &custom).expect("save config should succeed");
        let loaded = load_config_from_path(&path);
        assert_eq!(loaded, custom);

        // 仅含部分字段的旧配置应自动补齐其余默认值
        std::fs::write(&path, r#"{"auto_refresh_enabled": true, "ac_refresh_hz": 165}"#)
            .expect("write partial json");
        let partial = load_config_from_path(&path);
        assert!(partial.auto_refresh_enabled);
        assert_eq!(partial.ac_refresh_hz, 165);
        assert_eq!(partial.dc_refresh_hz, 60);
        assert!(partial.close_to_tray);
        assert!((partial.sleep_drain_alert_threshold_pct_per_hr - 3.0).abs() < f64::EPSILON);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_policy_backup_preserves_first_snapshot_and_clears() {
        let dir = temp_test_dir("backup");
        let path = dir.join("policy_backup.json");

        assert!(load_policy_backups_from_path(&path).is_empty());

        let first = PolicyBackupEntry {
            subgroup: "SUB_PROCESSOR".to_string(),
            setting: "be337238-0d82-4146-a960-4f3749d470c7".to_string(),
            ac_value: 2,
            dc_value: 2,
        };
        let second = PolicyBackupEntry {
            subgroup: "SUB_PROCESSOR".to_string(),
            setting: "be337238-0d82-4146-a960-4f3749d470c7".to_string(),
            ac_value: 0,
            dc_value: 0,
        };

        save_policy_backup_if_absent_at_path(&path, "cpu_boost", first.clone())
            .expect("first backup should succeed");
        save_policy_backup_if_absent_at_path(&path, "cpu_boost", second)
            .expect("second backup should be no-op");

        let map = load_policy_backups_from_path(&path);
        assert_eq!(map.len(), 1);
        assert_eq!(map.get("cpu_boost"), Some(&first));

        clear_policy_backups_at_path(&path).expect("clear should succeed");
        assert!(load_policy_backups_from_path(&path).is_empty());
        // 重复清除也应幂等成功
        clear_policy_backups_at_path(&path).expect("second clear should succeed");

        let _ = std::fs::remove_dir_all(&dir);
    }
}
