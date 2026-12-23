use std::sync::{Mutex, OnceLock};

use tauri::image::Image;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{App, AppHandle, Emitter, Manager};

use crate::battery::{self, LiveBatterySnapshot};
use crate::{autostart, display, keep_awake};

const TRAY_ID: &str = "slumber-tray";

static AUTOSTART_MENU_ITEM: OnceLock<Mutex<Option<CheckMenuItem<tauri::Wry>>>> = OnceLock::new();
static MAX_SUPPORTED_HZ: OnceLock<u32> = OnceLock::new();

pub fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn toggle_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let visible = window.is_visible().unwrap_or(false);
        let minimized = window.is_minimized().unwrap_or(false);
        if !visible || minimized {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        } else {
            let _ = window.hide();
        }
    }
}

/// 当从前端设置页切换开机自启时，同步刷新托盘勾选状态。
pub fn sync_autostart_menu_checked(enabled: bool) {
    if let Some(lock) = AUTOSTART_MENU_ITEM.get() {
        if let Ok(guard) = lock.lock() {
            if let Some(ref item) = *guard {
                let _ = item.set_checked(enabled);
            }
        }
    }
}

pub fn setup_tray(app: &App) -> tauri::Result<()> {
    let max_hz = display::get_display_refresh_state()
        .ok()
        .and_then(|s| s.supported_hz.into_iter().max())
        .unwrap_or(60);
    let _ = MAX_SUPPORTED_HZ.set(max_hz);

    let show_item = MenuItem::with_id(app, "tray_show", "显示主窗口", true, None::<&str>)?;

    let ka_30 = MenuItem::with_id(app, "tray_ka_30m", "保持常亮 30 分钟", true, None::<&str>)?;
    let ka_60 = MenuItem::with_id(app, "tray_ka_60m", "保持常亮 1 小时", true, None::<&str>)?;
    let ka_off = MenuItem::with_id(app, "tray_ka_off", "关闭保持常亮", true, None::<&str>)?;
    let keep_awake_submenu =
        Submenu::with_items(app, "保持常亮", true, &[&ka_30, &ka_60, &ka_off])?;

    let hz_60 = MenuItem::with_id(app, "tray_hz_60", "60 Hz（省电）", true, None::<&str>)?;
    let hz_max_label = format!("{} Hz（最高刷）", max_hz);
    let hz_max = MenuItem::with_id(app, "tray_hz_max", &hz_max_label, true, None::<&str>)?;
    let refresh_submenu = Submenu::with_items(app, "刷新率快捷切换", true, &[&hz_60, &hz_max])?;

    let autostart_checked = autostart::is_autostart_enabled();
    let autostart_item = CheckMenuItem::with_id(
        app,
        "tray_autostart",
        "开机自启",
        true,
        autostart_checked,
        None::<&str>,
    )?;
    let lock = AUTOSTART_MENU_ITEM.get_or_init(|| Mutex::new(None));
    if let Ok(mut guard) = lock.lock() {
        *guard = Some(autostart_item.clone());
    }

    let quit_item = MenuItem::with_id(app, "tray_quit", "退出 Slumber", true, None::<&str>)?;

    let sep1 = PredefinedMenuItem::separator(app)?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let sep3 = PredefinedMenuItem::separator(app)?;

    let menu = Menu::with_items(
        app,
        &[
            &show_item,
            &sep1,
            &keep_awake_submenu,
            &refresh_submenu,
            &sep2,
            &autostart_item,
            &sep3,
            &quit_item,
        ],
    )?;

    let initial_icon = render_tray_icon(None, "ac_idle");

    TrayIconBuilder::with_id(TRAY_ID)
        .icon(initial_icon)
        .tooltip("Slumber · 正在采集电源遥测...")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle_main_window(tray.app_handle());
            }
        })
        .on_menu_event(|app, event| match event.id().as_ref() {
            "tray_show" => {
                show_main_window(app);
            }
            "tray_ka_30m" => {
                let _ = keep_awake::apply_request(keep_awake::KeepAwakeRequest {
                    mode: "timed".to_string(),
                    duration_mins: Some(30),
                    target_process: None,
                    keep_display_on: true,
                    stop_on_battery: false,
                });
                let _ = app.emit("slumber://runtime-changed", ());
                let handle = app.clone();
                tauri::async_runtime::spawn(async move {
                    let snap = battery::get_live_battery_snapshot().await;
                    update_tray_telemetry(&handle, &snap);
                });
            }
            "tray_ka_60m" => {
                let _ = keep_awake::apply_request(keep_awake::KeepAwakeRequest {
                    mode: "timed".to_string(),
                    duration_mins: Some(60),
                    target_process: None,
                    keep_display_on: true,
                    stop_on_battery: false,
                });
                let _ = app.emit("slumber://runtime-changed", ());
                let handle = app.clone();
                tauri::async_runtime::spawn(async move {
                    let snap = battery::get_live_battery_snapshot().await;
                    update_tray_telemetry(&handle, &snap);
                });
            }
            "tray_ka_off" => {
                let _ = keep_awake::apply_request(keep_awake::KeepAwakeRequest {
                    mode: "off".to_string(),
                    duration_mins: None,
                    target_process: None,
                    keep_display_on: false,
                    stop_on_battery: false,
                });
                let _ = app.emit("slumber://runtime-changed", ());
                let handle = app.clone();
                tauri::async_runtime::spawn(async move {
                    let snap = battery::get_live_battery_snapshot().await;
                    update_tray_telemetry(&handle, &snap);
                });
            }
            "tray_hz_60" => {
                let handle = app.clone();
                std::thread::spawn(move || {
                    if display::set_display_refresh_rate(60).is_ok() {
                        let _ = handle.emit("slumber://runtime-changed", ());
                    }
                });
            }
            "tray_hz_max" => {
                let target = *MAX_SUPPORTED_HZ.get().unwrap_or(&60);
                let handle = app.clone();
                std::thread::spawn(move || {
                    if display::set_display_refresh_rate(target).is_ok() {
                        let _ = handle.emit("slumber://runtime-changed", ());
                    }
                });
            }
            "tray_autostart" => {
                let next = !autostart::is_autostart_enabled();
                if let Ok(actual) = autostart::set_autostart_enabled(next) {
                    sync_autostart_menu_checked(actual);
                    let _ = app.emit("slumber://runtime-changed", ());
                }
            }
            "tray_quit" => {
                let _ = keep_awake::apply_request(keep_awake::KeepAwakeRequest {
                    mode: "off".to_string(),
                    duration_mins: None,
                    target_process: None,
                    keep_display_on: false,
                    stop_on_battery: false,
                });
                app.exit(0);
            }
            _ => {}
        })
        .build(app)?;

    Ok(())
}

/// 根据最新电池遥测更新系统托盘动态数字图标与悬停实时瓦数 Tooltip。
pub fn update_tray_telemetry(app: &AppHandle, snap: &LiveBatterySnapshot) {
    let Some(tray) = app.tray_by_id(TRAY_ID) else {
        return;
    };

    let percent_opt = if snap.has_battery {
        Some(snap.percent)
    } else {
        None
    };

    let icon = render_tray_icon(percent_opt, &snap.state);
    let _ = tray.set_icon(Some(icon));

    let tooltip = format_tooltip(snap);
    let _ = tray.set_tooltip(Some(tooltip));
}

fn format_tooltip(snap: &LiveBatterySnapshot) -> String {
    let ka = keep_awake::get_status();
    let ka_suffix = if ka.active { " · 常亮中" } else { "" };

    if !snap.has_battery {
        return format!("Slumber · 交流供电 (无电池){}", ka_suffix);
    }

    let power_part = match snap.state.as_str() {
        "charging" => format!("+{:.1}W 充电中", snap.power_watts.abs()),
        "discharging" => format!("-{:.1}W 放电中", snap.power_watts.abs()),
        _ => {
            if snap.power_watts.abs() >= 0.1 {
                format!("{:+.1}W 已接电源", snap.power_watts)
            } else {
                "已接电源".to_string()
            }
        }
    };

    let voltage_part = if snap.voltage_volts > 0.1 {
        format!(" · {:.2}V", snap.voltage_volts)
    } else {
        String::new()
    };

    let eta_part = match (snap.state.as_str(), snap.estimated_minutes) {
        ("charging", Some(mins)) if mins > 0 => format!(" · 约 {} 充满", format_duration_zh(mins)),
        ("discharging", Some(mins)) if mins > 0 => {
            format!(" · 剩余约 {}", format_duration_zh(mins))
        }
        _ => String::new(),
    };

    format!(
        "Slumber · {}% ({}){}{}{}",
        snap.percent, power_part, voltage_part, eta_part, ka_suffix
    )
}

fn format_duration_zh(mins: u32) -> String {
    let h = mins / 60;
    let m = mins % 60;
    if h == 0 {
        format!("{} 分钟", m)
    } else if m == 0 {
        format!("{} 小时", h)
    } else {
        format!("{} 小时 {} 分钟", h, m)
    }
}

/// 渲染 32×32 RGBA 动态托盘微图标：深色圆角底 + 清晰 5×7 像素字体电量数字 + 底部 3px 状态色条。
fn render_tray_icon(percent: Option<u8>, state: &str) -> Image<'static> {
    const W: usize = 32;
    const H: usize = 32;
    let mut buf = vec![0u8; W * H * 4];

    let bg: [u8; 4] = [24, 27, 34, 255];
    let border: [u8; 4] = [62, 69, 84, 255];
    let fg: [u8; 4] = [244, 246, 250, 255];

    let bar_color: [u8; 4] = match state {
        "charging" => [46, 204, 113, 255],   // 充电绿
        "discharging" => {
            if percent.unwrap_or(50) <= 15 {
                [239, 68, 68, 255]           // 低电量红
            } else {
                [245, 158, 11, 255]          // 放电琥珀
            }
        }
        _ => [56, 189, 248, 255],            // 满电/AC蓝
    };

    // 绘制圆角矩形背景与 1px 柔和描边（半径 5px）
    for y in 0..H {
        for x in 0..W {
            if is_inside_rounded_rect(x, y, W, H, 5) {
                let is_edge = x == 0
                    || y == 0
                    || x == W - 1
                    || y == H - 1
                    || !is_inside_rounded_rect(x.saturating_sub(1), y, W, H, 5)
                    || !is_inside_rounded_rect((x + 1).min(W - 1), y, W, H, 5)
                    || !is_inside_rounded_rect(x, y.saturating_sub(1), W, H, 5)
                    || !is_inside_rounded_rect(x, (y + 1).min(H - 1), W, H, 5);
                let color = if is_edge { border } else { bg };
                set_pixel(&mut buf, W, x, y, color);
            }
        }
    }

    // 底部 3px 状态色条（y = 25..28, x = 4..28）
    for y in 25..28 {
        for x in 4..28 {
            set_pixel(&mut buf, W, x, y, bar_color);
        }
    }

    // 居中绘制电量数字（5x7 字体 2x 放大，高 14px，y = 6..20）
    match percent {
        Some(pct) if pct >= 100 => {
            // 100 采用紧凑 3 字符：'1'(2x2=4px) + 2 + '0'(4x2=8px) + 2 + '0'(4x2=8px) = 24px
            draw_compact_100(&mut buf, W, 4, 6, fg);
        }
        Some(pct) => {
            let tens = pct / 10;
            let ones = pct % 10;
            if tens == 0 {
                draw_glyph_5x7_2x(&mut buf, W, 11, 6, glyph_5x7((b'0' + ones) as char), fg);
            } else {
                draw_glyph_5x7_2x(&mut buf, W, 5, 6, glyph_5x7((b'0' + tens) as char), fg);
                draw_glyph_5x7_2x(&mut buf, W, 17, 6, glyph_5x7((b'0' + ones) as char), fg);
            }
        }
        None => {
            draw_glyph_5x7_2x(&mut buf, W, 5, 6, glyph_5x7('A'), fg);
            draw_glyph_5x7_2x(&mut buf, W, 17, 6, glyph_5x7('C'), fg);
        }
    }

    Image::new_owned(buf, W as u32, H as u32)
}

fn is_inside_rounded_rect(x: usize, y: usize, w: usize, h: usize, r: usize) -> bool {
    let rx = if x < r {
        (r - x) as i32
    } else if x >= w - r {
        (x - (w - 1 - r)) as i32
    } else {
        0
    };
    let ry = if y < r {
        (r - y) as i32
    } else if y >= h - r {
        (y - (h - 1 - r)) as i32
    } else {
        0
    };
    (rx * rx + ry * ry) <= ((r as i32) * (r as i32))
}

fn set_pixel(buf: &mut [u8], w: usize, x: usize, y: usize, rgba: [u8; 4]) {
    if x >= w || y >= 32 {
        return;
    }
    let idx = (y * w + x) * 4;
    buf[idx..idx + 4].copy_from_slice(&rgba);
}

fn draw_glyph_5x7_2x(
    buf: &mut [u8],
    w: usize,
    ox: usize,
    oy: usize,
    rows: [u8; 7],
    color: [u8; 4],
) {
    for (r, &bits) in rows.iter().enumerate() {
        for c in 0..5 {
            if (bits & (1 << (4 - c))) != 0 {
                let px = ox + c * 2;
                let py = oy + r * 2;
                set_pixel(buf, w, px, py, color);
                set_pixel(buf, w, px + 1, py, color);
                set_pixel(buf, w, px, py + 1, color);
                set_pixel(buf, w, px + 1, py + 1, color);
            }
        }
    }
}

fn draw_compact_100(buf: &mut [u8], w: usize, ox: usize, oy: usize, color: [u8; 4]) {
    // 2x7 的 '1'（2x 缩放为 4x14）
    let one: [u8; 7] = [0b01, 0b11, 0b01, 0b01, 0b01, 0b01, 0b11];
    // 4x7 的 '0'（2x 缩放为 8x14）
    let zero: [u8; 7] = [
        0b0110, 0b1001, 0b1001, 0b1001, 0b1001, 0b1001, 0b0110,
    ];

    for (r, &bits) in one.iter().enumerate() {
        for c in 0..2 {
            if (bits & (1 << (1 - c))) != 0 {
                let px = ox + c * 2;
                let py = oy + r * 2;
                set_pixel(buf, w, px, py, color);
                set_pixel(buf, w, px + 1, py, color);
                set_pixel(buf, w, px, py + 1, color);
                set_pixel(buf, w, px + 1, py + 1, color);
            }
        }
    }

    for &zx in &[ox + 6, ox + 16] {
        for (r, &bits) in zero.iter().enumerate() {
            for c in 0..4 {
                if (bits & (1 << (3 - c))) != 0 {
                    let px = zx + c * 2;
                    let py = oy + r * 2;
                    set_pixel(buf, w, px, py, color);
                    set_pixel(buf, w, px + 1, py, color);
                    set_pixel(buf, w, px, py + 1, color);
                    set_pixel(buf, w, px + 1, py + 1, color);
                }
            }
        }
    }
}

fn glyph_5x7(ch: char) -> [u8; 7] {
    match ch {
        '0' => [
            0b01110, 0b10001, 0b10011, 0b10101, 0b11001, 0b10001, 0b01110,
        ],
        '1' => [
            0b00100, 0b01100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110,
        ],
        '2' => [
            0b01110, 0b10001, 0b00001, 0b00110, 0b01000, 0b10000, 0b11111,
        ],
        '3' => [
            0b01110, 0b10001, 0b00001, 0b00110, 0b00001, 0b10001, 0b01110,
        ],
        '4' => [
            0b00010, 0b00110, 0b01010, 0b10010, 0b11111, 0b00010, 0b00010,
        ],
        '5' => [
            0b11111, 0b10000, 0b11110, 0b00001, 0b00001, 0b10001, 0b01110,
        ],
        '6' => [
            0b01110, 0b10000, 0b11110, 0b10001, 0b10001, 0b10001, 0b01110,
        ],
        '7' => [
            0b11111, 0b00001, 0b00010, 0b00100, 0b01000, 0b01000, 0b01000,
        ],
        '8' => [
            0b01110, 0b10001, 0b10001, 0b01110, 0b10001, 0b10001, 0b01110,
        ],
        '9' => [
            0b01110, 0b10001, 0b10001, 0b01111, 0b00001, 0b00010, 0b01100,
        ],
        'A' => [
            0b01110, 0b10001, 0b10001, 0b11111, 0b10001, 0b10001, 0b10001,
        ],
        'C' => [
            0b01110, 0b10001, 0b10000, 0b10000, 0b10000, 0b10001, 0b01110,
        ],
        _ => [0; 7],
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_render_tray_icon_dimensions() {
        for (pct, state) in [
            (Some(0), "discharging"),
            (Some(85), "charging"),
            (Some(100), "ac_idle"),
            (None, "no_battery"),
        ] {
            let img = render_tray_icon(pct, state);
            assert_eq!(img.width(), 32);
            assert_eq!(img.height(), 32);
            assert_eq!(img.rgba().len(), 32 * 32 * 4);
        }
    }

    #[test]
    fn test_format_tooltip_variants() {
        let snap = LiveBatterySnapshot {
            has_battery: true,
            percent: 97,
            power_online: true,
            state: "charging".to_string(),
            power_watts: 28.4,
            voltage_volts: 16.27,
            remaining_mwh: 75000,
            full_charge_mwh: 78000,
            design_capacity_mwh: 80000,
            health_percent: 97.5,
            cycle_count: 100,
            estimated_minutes: Some(12),
            active_power_scheme: "平衡".to_string(),
            timestamp_ms: 0,
        };
        let tip = format_tooltip(&snap);
        assert!(tip.contains("97%"));
        assert!(tip.contains("+28.4W 充电中"));
        assert!(tip.contains("16.27V"));
        assert!(tip.contains("12 分钟"));
    }
}
