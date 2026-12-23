mod battery;
mod battery_report;
mod cmd_util;
mod elevation;
mod offender_dict;
mod power_requests;
mod sleep_study;

use serde::Serialize;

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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            get_system_context,
            get_live_battery,
            get_battery_report,
            get_sleep_diagnostics,
            parse_sleepstudy_xml,
            get_power_requests,
            restart_as_admin,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Slumber application");
}
