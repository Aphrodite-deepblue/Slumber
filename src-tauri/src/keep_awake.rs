use std::collections::BTreeMap;
use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use chrono::Utc;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct KeepAwakeStatus {
    pub active: bool,
    pub mode: String, // "off" | "indefinite" | "timed" | "process"
    pub keep_display_on: bool,
    pub stop_on_battery: bool,
    pub target_process: Option<String>,
    pub remaining_secs: Option<u64>,
    pub started_at_ms: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct KeepAwakeRequest {
    pub mode: String,
    pub duration_mins: Option<u32>,
    pub target_process: Option<String>,
    pub keep_display_on: bool,
    pub stop_on_battery: bool,
}

#[derive(Debug, Clone)]
struct InternalState {
    active: bool,
    mode: String,
    keep_display_on: bool,
    stop_on_battery: bool,
    target_process: Option<String>,
    expires_at: Option<Instant>,
    started_at_ms: Option<i64>,
}

impl Default for InternalState {
    fn default() -> Self {
        Self {
            active: false,
            mode: "off".to_string(),
            keep_display_on: false,
            stop_on_battery: false,
            target_process: None,
            expires_at: None,
            started_at_ms: None,
        }
    }
}

impl InternalState {
    fn to_status(&self) -> KeepAwakeStatus {
        let remaining_secs = if self.active && self.mode == "timed" {
            self.expires_at.map(|exp| {
                let now = Instant::now();
                if exp > now {
                    exp.duration_since(now).as_secs()
                } else {
                    0
                }
            })
        } else {
            None
        };

        KeepAwakeStatus {
            active: self.active,
            mode: self.mode.clone(),
            keep_display_on: self.keep_display_on,
            stop_on_battery: self.stop_on_battery,
            target_process: self.target_process.clone(),
            remaining_secs,
            started_at_ms: self.started_at_ms,
        }
    }

    fn reset_off(&mut self) {
        self.active = false;
        self.mode = "off".to_string();
        self.target_process = None;
        self.expires_at = None;
        self.started_at_ms = None;
    }
}

enum WorkerCmd {
    Apply {
        req: KeepAwakeRequest,
        reply: Sender<Result<KeepAwakeStatus, String>>,
    },
    StopOnBattery,
}

struct KeepAwakeManager {
    tx: Sender<WorkerCmd>,
    state: Arc<Mutex<InternalState>>,
}

static MANAGER: OnceLock<KeepAwakeManager> = OnceLock::new();

#[cfg(windows)]
fn apply_thread_execution_state(active: bool, keep_display_on: bool) -> Result<(), String> {
    use windows::Win32::System::Power::{
        SetThreadExecutionState, ES_CONTINUOUS, ES_DISPLAY_REQUIRED, ES_SYSTEM_REQUIRED,
    };

    let flags = if active {
        if keep_display_on {
            ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED
        } else {
            ES_CONTINUOUS | ES_SYSTEM_REQUIRED
        }
    } else {
        ES_CONTINUOUS
    };

    let prev = unsafe { SetThreadExecutionState(flags) };
    if prev.0 == 0 {
        return Err("调用 Win32 SetThreadExecutionState 失败".to_string());
    }
    Ok(())
}

#[cfg(not(windows))]
fn apply_thread_execution_state(_active: bool, _keep_display_on: bool) -> Result<(), String> {
    Ok(())
}

fn manager() -> &'static KeepAwakeManager {
    MANAGER.get_or_init(|| {
        let state = Arc::new(Mutex::new(InternalState::default()));
        let state_worker = Arc::clone(&state);
        let (tx, rx) = mpsc::channel::<WorkerCmd>();

        std::thread::Builder::new()
            .name("slumber-keep-awake".to_string())
            .spawn(move || {
                let mut last_proc_check = Instant::now();

                loop {
                    let is_active = state_worker
                        .lock()
                        .map(|s| s.active)
                        .unwrap_or(false);

                    let msg = if is_active {
                        rx.recv_timeout(Duration::from_secs(1))
                    } else {
                        match rx.recv() {
                            Ok(cmd) => Ok(cmd),
                            Err(_) => Err(RecvTimeoutError::Disconnected),
                        }
                    };

                    match msg {
                        Ok(WorkerCmd::Apply { req, reply }) => {
                            let res = handle_apply(&state_worker, req);
                            last_proc_check = Instant::now();
                            let _ = reply.send(res);
                        }
                        Ok(WorkerCmd::StopOnBattery) => {
                            let should_stop = state_worker
                                .lock()
                                .map(|s| s.active && s.stop_on_battery)
                                .unwrap_or(false);
                            if should_stop {
                                let _ = apply_thread_execution_state(false, false);
                                if let Ok(mut guard) = state_worker.lock() {
                                    guard.reset_off();
                                }
                            }
                        }
                        Err(RecvTimeoutError::Timeout) => {
                            let mut should_disable = false;

                            if let Ok(guard) = state_worker.lock() {
                                if guard.active {
                                    if guard.mode == "timed" {
                                        if let Some(exp) = guard.expires_at {
                                            if Instant::now() >= exp {
                                                should_disable = true;
                                            }
                                        }
                                    } else if guard.mode == "process"
                                        && last_proc_check.elapsed() >= Duration::from_secs(3)
                                    {
                                        last_proc_check = Instant::now();
                                        if let Some(ref proc_name) = guard.target_process {
                                            if !is_process_running(proc_name) {
                                                should_disable = true;
                                            }
                                        } else {
                                            should_disable = true;
                                        }
                                    }
                                }
                            }

                            if should_disable {
                                let _ = apply_thread_execution_state(false, false);
                                if let Ok(mut guard) = state_worker.lock() {
                                    guard.reset_off();
                                }
                            }
                        }
                        Err(RecvTimeoutError::Disconnected) => {
                            let _ = apply_thread_execution_state(false, false);
                            break;
                        }
                    }
                }
            })
            .expect("failed to spawn slumber-keep-awake worker thread");

        KeepAwakeManager { tx, state }
    })
}

fn handle_apply(
    state: &Arc<Mutex<InternalState>>,
    req: KeepAwakeRequest,
) -> Result<KeepAwakeStatus, String> {
    let mode = req.mode.trim().to_ascii_lowercase();
    match mode.as_str() {
        "off" => {
            apply_thread_execution_state(false, false)?;
            let mut guard = state
                .lock()
                .map_err(|_| "Keep Awake 状态锁异常".to_string())?;
            guard.reset_off();
            guard.keep_display_on = req.keep_display_on;
            guard.stop_on_battery = req.stop_on_battery;
            Ok(guard.to_status())
        }
        "indefinite" => {
            apply_thread_execution_state(true, req.keep_display_on)?;
            let mut guard = state
                .lock()
                .map_err(|_| "Keep Awake 状态锁异常".to_string())?;
            guard.active = true;
            guard.mode = "indefinite".to_string();
            guard.keep_display_on = req.keep_display_on;
            guard.stop_on_battery = req.stop_on_battery;
            guard.target_process = None;
            guard.expires_at = None;
            guard.started_at_ms = Some(Utc::now().timestamp_millis());
            Ok(guard.to_status())
        }
        "timed" => {
            let mins = req.duration_mins.unwrap_or(0);
            if mins == 0 {
                return Err("定时常亮模式必须指定至少 1 分钟的时长".to_string());
            }
            apply_thread_execution_state(true, req.keep_display_on)?;
            let mut guard = state
                .lock()
                .map_err(|_| "Keep Awake 状态锁异常".to_string())?;
            guard.active = true;
            guard.mode = "timed".to_string();
            guard.keep_display_on = req.keep_display_on;
            guard.stop_on_battery = req.stop_on_battery;
            guard.target_process = None;
            guard.expires_at = Some(Instant::now() + Duration::from_secs(mins as u64 * 60));
            guard.started_at_ms = Some(Utc::now().timestamp_millis());
            Ok(guard.to_status())
        }
        "process" => {
            let proc_name = req
                .target_process
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| "跟踪进程模式必须指定目标进程名称".to_string())?
                .to_string();

            if !is_process_running(&proc_name) {
                return Err(format!(
                    "未检测到正在运行的进程 \"{}\"，请刷新进程列表后重试",
                    proc_name
                ));
            }

            apply_thread_execution_state(true, req.keep_display_on)?;
            let mut guard = state
                .lock()
                .map_err(|_| "Keep Awake 状态锁异常".to_string())?;
            guard.active = true;
            guard.mode = "process".to_string();
            guard.keep_display_on = req.keep_display_on;
            guard.stop_on_battery = req.stop_on_battery;
            guard.target_process = Some(proc_name);
            guard.expires_at = None;
            guard.started_at_ms = Some(Utc::now().timestamp_millis());
            Ok(guard.to_status())
        }
        other => Err(format!("不支持的 Keep Awake 模式: {}", other)),
    }
}

pub fn get_status() -> KeepAwakeStatus {
    let mgr = manager();
    mgr.state
        .lock()
        .map(|s| s.to_status())
        .unwrap_or_else(|_| InternalState::default().to_status())
}

pub fn apply_request(req: KeepAwakeRequest) -> Result<KeepAwakeStatus, String> {
    let mgr = manager();
    let (reply_tx, reply_rx) = mpsc::channel();
    mgr.tx
        .send(WorkerCmd::Apply {
            req,
            reply: reply_tx,
        })
        .map_err(|_| "Keep Awake 后台线程通信失败".to_string())?;

    reply_rx
        .recv_timeout(Duration::from_secs(5))
        .map_err(|_| "等待 Keep Awake 后台线程响应超时".to_string())?
}

/// 若当前处于 Keep Awake 活跃态且勾选了「拔电自动停止」，则自动释放防睡眠状态。
pub fn stop_if_battery_disconnected() {
    if let Some(mgr) = MANAGER.get() {
        let _ = mgr.tx.send(WorkerCmd::StopOnBattery);
    }
}

const EXCLUDED_SYSTEM_PROCESSES: &[&str] = &[
    "[system process]",
    "system",
    "idle",
    "registry",
    "secure system",
    "memory compression",
    "smss.exe",
    "csrss.exe",
    "wininit.exe",
    "services.exe",
    "lsass.exe",
    "lsaiso.exe",
    "svchost.exe",
    "fontdrvhost.exe",
    "winlogon.exe",
    "dwm.exe",
    "conhost.exe",
    "sihost.exe",
    "taskhostw.exe",
    "ctfmon.exe",
    "dllhost.exe",
    "wmiprvse.exe",
    "spoolsv.exe",
    "audiodg.exe",
    "dashost.exe",
    "aggregatorhost.exe",
    "runtimebroker.exe",
];

#[cfg(windows)]
fn enumerate_all_process_names() -> Vec<String> {
    use std::mem::{size_of, zeroed};

    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };

    let mut names = Vec::new();
    unsafe {
        let Ok(snapshot) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
            return names;
        };

        let mut entry: PROCESSENTRY32W = zeroed();
        entry.dwSize = size_of::<PROCESSENTRY32W>() as u32;

        if Process32FirstW(snapshot, &mut entry).is_ok() {
            loop {
                let len = entry
                    .szExeFile
                    .iter()
                    .position(|&c| c == 0)
                    .unwrap_or(entry.szExeFile.len());
                let name = String::from_utf16_lossy(&entry.szExeFile[..len])
                    .trim()
                    .to_string();
                if !name.is_empty() {
                    names.push(name);
                }

                if Process32NextW(snapshot, &mut entry).is_err() {
                    break;
                }
            }
        }

        let _ = CloseHandle(snapshot);
    }

    names
}

#[cfg(not(windows))]
fn enumerate_all_process_names() -> Vec<String> {
    Vec::new()
}

fn is_process_running(target_name: &str) -> bool {
    let target_lower = target_name.trim().to_ascii_lowercase();
    if target_lower.is_empty() {
        return false;
    }
    enumerate_all_process_names()
        .into_iter()
        .any(|name| name.to_ascii_lowercase() == target_lower)
}

/// 枚举当前运行中的常见用户进程（去重、按名称不区分大小写升序排序，排除 System/Idle 等系统底层进程）。
pub fn list_running_processes() -> Vec<String> {
    let mut dedup: BTreeMap<String, String> = BTreeMap::new();
    for name in enumerate_all_process_names() {
        let lower = name.to_ascii_lowercase();
        if EXCLUDED_SYSTEM_PROCESSES.contains(&lower.as_str()) {
            continue;
        }
        if !lower.ends_with(".exe") {
            continue;
        }
        dedup.entry(lower).or_insert(name);
    }
    dedup.into_values().collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_keep_awake_validation() {
        let bad_mode = apply_request(KeepAwakeRequest {
            mode: "invalid_mode".to_string(),
            duration_mins: None,
            target_process: None,
            keep_display_on: false,
            stop_on_battery: false,
        });
        assert!(bad_mode.is_err());

        let zero_mins = apply_request(KeepAwakeRequest {
            mode: "timed".to_string(),
            duration_mins: Some(0),
            target_process: None,
            keep_display_on: false,
            stop_on_battery: false,
        });
        assert!(zero_mins.is_err());

        let off = apply_request(KeepAwakeRequest {
            mode: "off".to_string(),
            duration_mins: None,
            target_process: None,
            keep_display_on: false,
            stop_on_battery: false,
        })
        .expect("turning off keep awake should succeed");
        assert!(!off.active);
        assert_eq!(off.mode, "off");
    }

    #[test]
    fn test_list_running_processes_filters_system() {
        let procs = list_running_processes();
        assert!(!procs.iter().any(|p| p.eq_ignore_ascii_case("System")));
        assert!(!procs.iter().any(|p| p.eq_ignore_ascii_case("Idle")));
    }
}
