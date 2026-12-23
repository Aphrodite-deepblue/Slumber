use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DisplayRefreshState {
    pub device_name: String,
    pub width: u32,
    pub height: u32,
    pub current_hz: u32,
    pub supported_hz: Vec<u32>,
}

#[cfg(windows)]
fn wide_buf_to_string(buf: &[u16]) -> String {
    let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    String::from_utf16_lossy(&buf[..len]).trim().to_string()
}

#[cfg(windows)]
fn detect_primary_display_name() -> Option<String> {
    use std::mem::{size_of, zeroed};

    use windows::core::PCWSTR;
    use windows::Win32::Graphics::Gdi::{
        EnumDisplayDevicesW, DISPLAY_DEVICEW, DISPLAY_DEVICE_PRIMARY_DEVICE,
    };

    unsafe {
        let mut idx: u32 = 0;
        loop {
            let mut adapter: DISPLAY_DEVICEW = zeroed();
            adapter.cb = size_of::<DISPLAY_DEVICEW>() as u32;
            if !EnumDisplayDevicesW(PCWSTR::null(), idx, &mut adapter, 0).as_bool() {
                break;
            }
            if (adapter.StateFlags & DISPLAY_DEVICE_PRIMARY_DEVICE).0 != 0 {
                let mut monitor: DISPLAY_DEVICEW = zeroed();
                monitor.cb = size_of::<DISPLAY_DEVICEW>() as u32;
                if EnumDisplayDevicesW(
                    PCWSTR(adapter.DeviceName.as_ptr()),
                    0,
                    &mut monitor,
                    0,
                )
                .as_bool()
                {
                    let mon_name = wide_buf_to_string(&monitor.DeviceString);
                    if !mon_name.is_empty() {
                        return Some(mon_name);
                    }
                }
                let adapter_name = wide_buf_to_string(&adapter.DeviceString);
                if !adapter_name.is_empty() {
                    return Some(adapter_name);
                }
                let dev_name = wide_buf_to_string(&adapter.DeviceName);
                if !dev_name.is_empty() {
                    return Some(dev_name);
                }
            }
            idx += 1;
        }
    }
    None
}

/// 获取主显示器当前分辨率、色深及支持的全部刷新率（去重升序）。
#[cfg(windows)]
pub fn get_display_refresh_state() -> Result<DisplayRefreshState, String> {
    use std::mem::{size_of, zeroed};

    use windows::core::PCWSTR;
    use windows::Win32::Graphics::Gdi::{
        EnumDisplaySettingsW, DEVMODEW, ENUM_CURRENT_SETTINGS, ENUM_DISPLAY_SETTINGS_MODE,
    };

    unsafe {
        let mut cur: DEVMODEW = zeroed();
        cur.dmSize = size_of::<DEVMODEW>() as u16;

        if !EnumDisplaySettingsW(PCWSTR::null(), ENUM_CURRENT_SETTINGS, &mut cur).as_bool() {
            return Err("无法读取当前主显示器模式 (EnumDisplaySettingsW 失败)".to_string());
        }

        let width = cur.dmPelsWidth;
        let height = cur.dmPelsHeight;
        let bpp = cur.dmBitsPerPel;
        let current_hz = cur.dmDisplayFrequency;

        let mut hz_set = BTreeSet::new();
        if current_hz > 1 {
            hz_set.insert(current_hz);
        }

        let mut mode_idx: u32 = 0;
        loop {
            let mut mode: DEVMODEW = zeroed();
            mode.dmSize = size_of::<DEVMODEW>() as u16;
            if !EnumDisplaySettingsW(
                PCWSTR::null(),
                ENUM_DISPLAY_SETTINGS_MODE(mode_idx),
                &mut mode,
            )
            .as_bool()
            {
                break;
            }
            mode_idx += 1;

            if mode.dmPelsWidth == width
                && mode.dmPelsHeight == height
                && mode.dmBitsPerPel == bpp
                && mode.dmDisplayFrequency > 1
            {
                hz_set.insert(mode.dmDisplayFrequency);
            }
        }

        let device_name = detect_primary_display_name()
            .or_else(|| {
                let name = wide_buf_to_string(&cur.dmDeviceName);
                if name.is_empty() {
                    None
                } else {
                    Some(name)
                }
            })
            .unwrap_or_else(|| "主显示器".to_string());

        Ok(DisplayRefreshState {
            device_name,
            width,
            height,
            current_hz,
            supported_hz: hz_set.into_iter().collect(),
        })
    }
}

#[cfg(not(windows))]
pub fn get_display_refresh_state() -> Result<DisplayRefreshState, String> {
    Err("仅支持 Windows 平台读取显示器刷新率".to_string())
}

/// 切换主显示器刷新率，返回切换后的最新状态。
#[cfg(windows)]
pub fn set_display_refresh_rate(target_hz: u32) -> Result<DisplayRefreshState, String> {
    use std::mem::{size_of, zeroed};

    use windows::core::PCWSTR;
    use windows::Win32::Graphics::Gdi::{
        ChangeDisplaySettingsExW, EnumDisplaySettingsW, CDS_UPDATEREGISTRY, DEVMODEW,
        DISP_CHANGE_BADMODE, DISP_CHANGE_FAILED, DISP_CHANGE_RESTART, DISP_CHANGE_SUCCESSFUL,
        DM_DISPLAYFREQUENCY, ENUM_CURRENT_SETTINGS,
    };

    let current = get_display_refresh_state()?;
    if !current.supported_hz.contains(&target_hz) {
        return Err(format!(
            "当前分辨率 ({}×{}) 不支持 {}Hz 刷新率（支持: {:?}）",
            current.width, current.height, target_hz, current.supported_hz
        ));
    }

    if current.current_hz == target_hz {
        return Ok(current);
    }

    unsafe {
        let mut dm: DEVMODEW = zeroed();
        dm.dmSize = size_of::<DEVMODEW>() as u16;
        if !EnumDisplaySettingsW(PCWSTR::null(), ENUM_CURRENT_SETTINGS, &mut dm).as_bool() {
            return Err("读取当前显示配置失败，无法切换刷新率".to_string());
        }

        dm.dmDisplayFrequency = target_hz;
        dm.dmFields = DM_DISPLAYFREQUENCY;

        let res = ChangeDisplaySettingsExW(
            PCWSTR::null(),
            Some(&dm),
            None,
            CDS_UPDATEREGISTRY,
            None,
        );

        if res == DISP_CHANGE_SUCCESSFUL || res == DISP_CHANGE_RESTART {
            get_display_refresh_state()
        } else if res == DISP_CHANGE_BADMODE {
            Err(format!("显示器驱动拒绝切换至 {}Hz（模式不受支持）", target_hz))
        } else if res == DISP_CHANGE_FAILED {
            Err(format!("切换至 {}Hz 失败（显卡驱动返回 DISP_CHANGE_FAILED）", target_hz))
        } else {
            Err(format!("切换至 {}Hz 失败，错误码: {}", target_hz, res.0))
        }
    }
}

#[cfg(not(windows))]
pub fn set_display_refresh_rate(_target_hz: u32) -> Result<DisplayRefreshState, String> {
    Err("仅支持 Windows 平台切换显示器刷新率".to_string())
}

/// 检测前台窗口是否覆盖主屏全屏（排除桌面/任务栏与 Slumber 自身），用于全屏游戏防误切保护。
#[cfg(windows)]
pub fn is_foreground_fullscreen() -> bool {
    use std::mem::{size_of, zeroed};

    use windows::Win32::Foundation::RECT;
    use windows::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTOPRIMARY,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        GetClassNameW, GetDesktopWindow, GetForegroundWindow, GetShellWindow, GetWindowLongW,
        GetWindowRect, GetWindowThreadProcessId, IsIconic, IsWindowVisible, GWL_STYLE, WS_CAPTION,
    };

    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.0.is_null() {
            return false;
        }
        if hwnd == GetDesktopWindow() || hwnd == GetShellWindow() {
            return false;
        }
        if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
            return false;
        }

        let mut fg_pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, Some(&mut fg_pid));
        if fg_pid == std::process::id() {
            return false;
        }

        let mut class_buf = [0u16; 128];
        let class_len = GetClassNameW(hwnd, &mut class_buf);
        if class_len > 0 {
            let class_name = String::from_utf16_lossy(&class_buf[..class_len as usize]);
            if matches!(
                class_name.as_str(),
                "Progman"
                    | "WorkerW"
                    | "Shell_TrayWnd"
                    | "Shell_SecondaryTrayWnd"
                    | "NotifyIconOverflowWindow"
            ) {
                return false;
            }
        }

        let mut win_rect: RECT = zeroed();
        if GetWindowRect(hwnd, &mut win_rect).is_err() {
            return false;
        }
        if win_rect.right <= win_rect.left || win_rect.bottom <= win_rect.top {
            return false;
        }

        let hmon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTOPRIMARY);
        if hmon.0.is_null() {
            return false;
        }

        let mut mi: MONITORINFO = zeroed();
        mi.cbSize = size_of::<MONITORINFO>() as u32;
        if !GetMonitorInfoW(hmon, &mut mi).as_bool() {
            return false;
        }

        let mon = mi.rcMonitor;
        let covers_monitor = win_rect.left <= mon.left
            && win_rect.top <= mon.top
            && win_rect.right >= mon.right
            && win_rect.bottom >= mon.bottom;

        if !covers_monitor {
            return false;
        }

        let work = mi.rcWork;
        let has_taskbar_area = work.left != mon.left
            || work.top != mon.top
            || work.right != mon.right
            || work.bottom != mon.bottom;

        if has_taskbar_area {
            // 任务栏可见时，只有真正覆盖整个屏幕（含任务栏区域）的窗口才算全屏
            return true;
        }

        // 任务栏自动隐藏时，进一步排除带标准标题栏的普通最大化窗口
        let style = GetWindowLongW(hwnd, GWL_STYLE);
        (style & WS_CAPTION.0 as i32) != WS_CAPTION.0 as i32
    }
}

#[cfg(not(windows))]
pub fn is_foreground_fullscreen() -> bool {
    false
}
