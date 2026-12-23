use serde::Serialize;

#[derive(Debug, Serialize)]
pub struct AppBootstrapInfo {
    pub app_name: String,
    pub version: String,
    pub sleep_mode: String,
    pub is_elevated: bool,
}

#[tauri::command]
fn get_bootstrap_info() -> AppBootstrapInfo {
    AppBootstrapInfo {
        app_name: "Slumber".to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        sleep_mode: "Detecting...".to_string(),
        is_elevated: false,
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![get_bootstrap_info])
        .run(tauri::generate_context!())
        .expect("error while running Slumber application");
}
