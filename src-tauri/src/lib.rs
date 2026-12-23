mod autostart;
mod battery;
mod battery_report;
mod cmd_util;
mod config;
mod display;
mod elevation;
mod keep_awake;
mod offender_dict;
mod power_monitor;
mod power_policy;
mod power_requests;
mod sleep_study;
mod tray;
mod wake_control;

use serde::Serialize;
use tauri::Manager;

#[derive(Debug, Clone, Serialize)]
pub struct SystemContext {
    pub app_name: String,
    pub version: String,
    pub is_elevated: bool,
    pub sleep_mode: String,
    pub supports_s0ix: bool,
    pub supports_s3: bool,
    pub supports_hibernate: bool,
    pub device_model: String,
    pub active_power_scheme: String,
}

async fn detect_device_model() -> String {
    let out = cmd_util::run_hidden(
        "reg",
        &["query", r"HKLM\HARDWARE\DESCRIPTION\System\BIOS"],
    )
    .await;

    if let Ok(res) = out {
        if res.exit_code == 0 {
            let mut manufacturer = String::new();
            let mut product = String::new();

            for line in res.stdout.lines() {
                let trimmed = line.trim();
                if let Some(val) = extract_reg_sz(trimmed, "SystemManufacturer") {
                    manufacturer = val;
                } else if let Some(val) = extract_reg_sz(trimmed, "SystemProductName") {
                    product = val;
                }
            }

            let combined = match (manufacturer.is_empty(), product.is_empty()) {
                (false, false) => {
                    if product
                        .to_ascii_lowercase()
                        .starts_with(&manufacturer.to_ascii_lowercase())
                    {
                        product
                    } else {
                        format!("{} {}", manufacturer, product)
                    }
                }
                (true, false) => product,
                (false, true) => manufacturer,
                (true, true) => String::new(),
            };

            if !combined.is_empty() {
                return combined;
            }
        }
    }

    std::env::var("COMPUTERNAME").unwrap_or_else(|_| "Windows PC".to_string())
}

fn extract_reg_sz(line: &str, key: &str) -> Option<String> {
    if !line.starts_with(key) {
        return None;
    }
    let after_key = line.strip_prefix(key)?.trim_start();
    let after_type = after_key.strip_prefix("REG_SZ")?.trim();
    if after_type.is_empty() {
        None
    } else {
        Some(after_type.to_string())
    }
}

/* ============================================================================
 * v0.1.0 基础只读诊断与提权命令
 * ========================================================================== */

#[tauri::command]
async fn get_system_context() -> SystemContext {
    let is_elevated = elevation::is_elevated();
    let (caps, device_model, active_power_scheme) = tokio::join!(
        sleep_study::detect_sleep_capabilities(),
        detect_device_model(),
        battery::get_active_power_scheme(),
    );

    SystemContext {
        app_name: "Slumber".to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        is_elevated,
        sleep_mode: caps.active_mode,
        supports_s0ix: caps.supports_s0ix,
        supports_s3: caps.supports_s3,
        supports_hibernate: caps.supports_hibernate,
        device_model,
        active_power_scheme,
    }
}

#[tauri::command]
async fn get_live_battery() -> battery::LiveBatterySnapshot {
    battery::get_live_battery_snapshot().await
}

#[tauri::command]
async fn get_battery_report() -> Result<battery_report::BatteryReportData, String> {
    battery_report::collect_battery_report().await
}

#[tauri::command]
async fn get_sleep_diagnostics() -> Result<sleep_study::SleepDiagnosticsData, String> {
    let is_elevated = elevation::is_elevated();
    sleep_study::collect_sleep_diagnostics(is_elevated).await
}

#[tauri::command]
fn parse_sleepstudy_xml(
    xml_content: String,
) -> Result<sleep_study::SleepDiagnosticsData, String> {
    sleep_study::parse_sleepstudy_xml_content(&xml_content)
}

#[tauri::command]
async fn get_power_requests() -> Result<power_requests::PowerRequestsData, String> {
    let is_elevated = elevation::is_elevated();
    power_requests::scan_power_requests(is_elevated).await
}

#[tauri::command]
async fn restart_as_admin(app: tauri::AppHandle) -> Result<(), String> {
    if elevation::is_elevated() {
        return Ok(());
    }
    tokio::task::spawn_blocking(elevation::restart_as_admin)
        .await
        .map_err(|e| format!("提权任务调度失败: {}", e))??;

    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        app.exit(0);
    });
    Ok(())
}

/* ============================================================================
 * v0.2.0 自动化配置、显示器刷新率、电源方案与 CPU 睿频
 * ========================================================================== */

#[tauri::command]
fn get_automation_config() -> config::AutomationConfig {
    config::load_config()
}

#[tauri::command]
fn save_automation_config(config: config::AutomationConfig) -> Result<(), String> {
    config::save_config(&config)
}

#[tauri::command]
async fn get_display_refresh_state() -> Result<display::DisplayRefreshState, String> {
    tokio::task::spawn_blocking(display::get_display_refresh_state)
        .await
        .map_err(|e| format!("读取显示器状态任务失败: {}", e))?
}

#[tauri::command]
async fn set_display_refresh_rate(target_hz: u32) -> Result<display::DisplayRefreshState, String> {
    tokio::task::spawn_blocking(move || display::set_display_refresh_rate(target_hz))
        .await
        .map_err(|e| format!("切换显示器刷新率任务失败: {}", e))?
}

#[tauri::command]
async fn list_power_schemes() -> Result<Vec<power_policy::PowerSchemeInfo>, String> {
    power_policy::list_power_schemes().await
}

#[tauri::command]
async fn set_active_power_scheme(guid: String) -> Result<(), String> {
    power_policy::set_active_power_scheme(&guid).await
}

#[tauri::command]
async fn get_cpu_boost_state() -> Result<power_policy::CpuBoostState, String> {
    power_policy::get_cpu_boost_state().await
}

#[tauri::command]
async fn set_cpu_boost_mode(
    ac_index: Option<u32>,
    dc_index: Option<u32>,
) -> Result<power_policy::CpuBoostState, String> {
    power_policy::set_cpu_boost_mode(ac_index, dc_index).await
}

/* ============================================================================
 * v0.2.0 外设唤醒控制、睡眠医生与电源锁忽略规则
 * ========================================================================== */

#[tauri::command]
async fn list_manageable_wake_devices() -> Result<Vec<wake_control::ManageableWakeDevice>, String> {
    wake_control::list_manageable_wake_devices().await
}

#[tauri::command]
async fn set_device_wake_enabled(device_name: String, enabled: bool) -> Result<(), String> {
    wake_control::set_device_wake_enabled(&device_name, enabled).await
}

#[tauri::command]
async fn get_sleep_doctor_status() -> Result<power_policy::SleepDoctorStatus, String> {
    power_policy::get_sleep_doctor_status().await
}

#[tauri::command]
async fn update_sleep_policy(
    policy_key: String,
    ac_value: Option<u32>,
    dc_value: Option<u32>,
) -> Result<power_policy::SleepDoctorStatus, String> {
    power_policy::update_sleep_policy(&policy_key, ac_value, dc_value).await
}

#[tauri::command]
async fn set_hibernate_enabled(enabled: bool) -> Result<power_policy::SleepDoctorStatus, String> {
    power_policy::set_hibernate_enabled(enabled).await
}

#[tauri::command]
async fn apply_sleep_doctor_preset() -> Result<power_policy::SleepDoctorStatus, String> {
    power_policy::apply_sleep_doctor_preset().await
}

#[tauri::command]
async fn restore_policy_backup() -> Result<power_policy::SleepDoctorStatus, String> {
    power_policy::restore_policy_backup().await
}

#[tauri::command]
async fn list_request_overrides() -> Result<Vec<power_requests::PowerRequestOverride>, String> {
    let is_elevated = elevation::is_elevated();
    power_requests::list_request_overrides(is_elevated).await
}

#[tauri::command]
async fn add_request_override(
    caller_type: String,
    target: String,
    request_types: Vec<String>,
) -> Result<(), String> {
    power_requests::add_request_override(&caller_type, &target, &request_types).await
}

#[tauri::command]
async fn remove_request_override(caller_type: String, target: String) -> Result<(), String> {
    power_requests::remove_request_override(&caller_type, &target).await
}

/* ============================================================================
 * v0.2.0 Keep Awake 临时常亮与开机自启
 * ========================================================================== */

#[tauri::command]
fn get_keep_awake_status() -> keep_awake::KeepAwakeStatus {
    keep_awake::get_status()
}

#[tauri::command]
async fn set_keep_awake(
    request: keep_awake::KeepAwakeRequest,
) -> Result<keep_awake::KeepAwakeStatus, String> {
    tokio::task::spawn_blocking(move || keep_awake::apply_request(request))
        .await
        .map_err(|e| format!("Keep Awake 任务调度失败: {}", e))?
}

#[tauri::command]
async fn list_running_processes() -> Vec<String> {
    tokio::task::spawn_blocking(keep_awake::list_running_processes)
        .await
        .unwrap_or_default()
}

#[tauri::command]
async fn get_autostart_enabled() -> bool {
    tokio::task::spawn_blocking(autostart::is_autostart_enabled)
        .await
        .unwrap_or(false)
}

#[tauri::command]
async fn set_autostart_enabled(enabled: bool) -> Result<bool, String> {
    let actual = tokio::task::spawn_blocking(move || autostart::set_autostart_enabled(enabled))
        .await
        .map_err(|e| format!("设置开机自启任务失败: {}", e))??;
    tray::sync_autostart_menu_checked(actual);
    Ok(actual)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            tray::setup_tray(app)?;
            power_monitor::start_background_monitor(app.handle().clone());

            let launched_minimized = std::env::args().any(|arg| arg == "--minimized");
            let cfg = config::load_config();
            if launched_minimized || cfg.start_minimized {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.hide();
                }
            }

            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" && config::load_config().close_to_tray {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_system_context,
            get_live_battery,
            get_battery_report,
            get_sleep_diagnostics,
            parse_sleepstudy_xml,
            get_power_requests,
            restart_as_admin,
            get_automation_config,
            save_automation_config,
            get_display_refresh_state,
            set_display_refresh_rate,
            list_power_schemes,
            set_active_power_scheme,
            get_cpu_boost_state,
            set_cpu_boost_mode,
            list_manageable_wake_devices,
            set_device_wake_enabled,
            get_sleep_doctor_status,
            update_sleep_policy,
            set_hibernate_enabled,
            apply_sleep_doctor_preset,
            restore_policy_backup,
            list_request_overrides,
            add_request_override,
            remove_request_override,
            get_keep_awake_status,
            set_keep_awake,
            list_running_processes,
            get_autostart_enabled,
            set_autostart_enabled,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Slumber application");
}
