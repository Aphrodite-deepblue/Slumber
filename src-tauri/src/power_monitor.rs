use std::time::{Duration, Instant};

use chrono::Utc;
use tauri::{AppHandle, Emitter};
use tauri_plugin_notification::NotificationExt;

use crate::{battery, config, display, keep_awake, power_policy, tray};

const MONITOR_INTERVAL_SECS: u64 = 3;
const SLEEP_JUMP_THRESHOLD_SECS: f64 = 120.0;
const MIN_SLEEP_DURATION_FOR_ALERT_SECS: f64 = 600.0;
const MIN_SLEEP_DRAIN_PCT_FOR_ALERT: f64 = 1.5;
const UNDERPOWER_WATTS_THRESHOLD: f64 = -2.0;
const UNDERPOWER_DURATION_SECS: u64 = 30;

/// 启动后台电源与睡眠异常守护任务（每 3 秒无阻塞轮询一次）。
pub fn start_background_monitor(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut prev_power_online: Option<bool> = None;
        let mut prev_instant = Instant::now();
        let mut prev_utc_ms = Utc::now().timestamp_millis();
        let mut prev_has_battery = false;
        let mut prev_remaining_mwh: u32 = 0;
        let mut prev_full_mwh: u32 = 0;

        let mut underpower_since: Option<Instant> = None;
        let mut underpower_notified_this_plug = false;

        loop {
            let snap = battery::get_live_battery_snapshot().await;

            // 1. 实时同步托盘微图标与悬停瓦数
            tray::update_tray_telemetry(&app, &snap);

            let cfg = config::load_config();
            let now_instant = Instant::now();
            let now_utc_ms = Utc::now().timestamp_millis();

            // 2. 检测系统睡眠唤醒跳变（对比 Instant 单调时长与 Utc 墙钟时长差值 > 120s，同时兼容 S0ix 挂起）
            if prev_power_online.is_some() {
                let mono_delta_secs = now_instant
                    .saturating_duration_since(prev_instant)
                    .as_secs_f64();
                let wall_delta_secs = (now_utc_ms - prev_utc_ms) as f64 / 1000.0;
                let clock_jump_secs = wall_delta_secs - mono_delta_secs;

                let is_sleep_resume = clock_jump_secs > SLEEP_JUMP_THRESHOLD_SECS
                    || (wall_delta_secs > SLEEP_JUMP_THRESHOLD_SECS
                        && mono_delta_secs > SLEEP_JUMP_THRESHOLD_SECS);

                if is_sleep_resume
                    && cfg.sleep_drain_alert_enabled
                    && prev_has_battery
                    && snap.has_battery
                    && prev_full_mwh > 0
                    && prev_remaining_mwh > snap.remaining_mwh
                {
                    let drained_mwh = prev_remaining_mwh - snap.remaining_mwh;
                    let drained_pct = (drained_mwh as f64 / prev_full_mwh as f64) * 100.0;
                    let sleep_hours = wall_delta_secs / 3600.0;
                    if wall_delta_secs >= MIN_SLEEP_DURATION_FOR_ALERT_SECS
                        && sleep_hours > 0.0
                        && drained_pct >= MIN_SLEEP_DRAIN_PCT_FOR_ALERT
                    {
                        let rate_pct_per_hr = drained_pct / sleep_hours;
                        if rate_pct_per_hr > cfg.sleep_drain_alert_threshold_pct_per_hr {
                            let sleep_mins = (wall_delta_secs / 60.0).round() as u64;
                            let body = format!(
                                "休眠约 {} 分钟期间掉电 {:.1}%（{:.1}%/小时，已超 {:.1}%/小时阈值），请打开 Slumber 排查唤醒元凶。",
                                sleep_mins,
                                drained_pct,
                                rate_pct_per_hr,
                                cfg.sleep_drain_alert_threshold_pct_per_hr
                            );
                            send_notification(&app, "Slumber · 检测到睡眠异常掉电", &body);
                        }
                    }
                }
            }

            // 3. 检测 AC ↔ DC 状态翻转并执行插拔电自动化动作
            if let Some(was_online) = prev_power_online {
                if was_online != snap.power_online {
                    let now_online = snap.power_online;
                    underpower_since = None;
                    underpower_notified_this_plug = false;

                    let mut runtime_changed = false;

                    // 拔电时若 Keep Awake 开启了「拔电自动停止」，立即释放防睡眠状态
                    if !now_online {
                        keep_awake::stop_if_battery_disconnected();
                        runtime_changed = true;
                    }

                    // 自动切换刷新率（支持全屏游戏防误切保护）
                    if cfg.auto_refresh_enabled {
                        let target_hz = if now_online {
                            cfg.ac_refresh_hz
                        } else {
                            cfg.dc_refresh_hz
                        };
                        if target_hz > 0 {
                            let skip_fullscreen = cfg.skip_refresh_in_fullscreen;
                            let switched = tokio::task::spawn_blocking(move || {
                                if skip_fullscreen && display::is_foreground_fullscreen() {
                                    return false;
                                }
                                display::set_display_refresh_rate(target_hz).is_ok()
                            })
                            .await
                            .unwrap_or(false);
                            if switched {
                                runtime_changed = true;
                            }
                        }
                    }

                    // 自动切换电源计划
                    if cfg.auto_scheme_enabled {
                        let target_guid = if now_online {
                            cfg.ac_scheme_guid.clone()
                        } else {
                            cfg.dc_scheme_guid.clone()
                        };
                        if let Some(guid) = target_guid {
                            let trimmed = guid.trim();
                            if !trimmed.is_empty()
                                && power_policy::set_active_power_scheme(trimmed).await.is_ok()
                            {
                                runtime_changed = true;
                            }
                        }
                    }

                    if runtime_changed {
                        let _ = app.emit("slumber://runtime-changed", ());
                    }
                }
            }

            // 4. 充电器功率不足（边充边掉电）监控：插电连续 > 30 秒且净功率 < -2.0W，单次插电仅提醒一次
            if snap.has_battery
                && snap.power_online
                && snap.power_watts < UNDERPOWER_WATTS_THRESHOLD
            {
                let start = *underpower_since.get_or_insert(now_instant);
                if cfg.charger_underpower_alert_enabled
                    && !underpower_notified_this_plug
                    && start.elapsed() >= Duration::from_secs(UNDERPOWER_DURATION_SECS)
                {
                    underpower_notified_this_plug = true;
                    let body = format!(
                        "当前已接通电源但电池仍在净放电（{:.1}W），充电器功率可能低于整机负载。",
                        snap.power_watts
                    );
                    send_notification(&app, "Slumber · 充电器功率不足（边充边掉电）", &body);
                }
            } else {
                underpower_since = None;
                if !snap.power_online {
                    underpower_notified_this_plug = false;
                }
            }

            prev_power_online = Some(snap.power_online);
            prev_instant = now_instant;
            prev_utc_ms = now_utc_ms;
            prev_has_battery = snap.has_battery;
            prev_remaining_mwh = snap.remaining_mwh;
            prev_full_mwh = snap.full_charge_mwh;

            tokio::time::sleep(Duration::from_secs(MONITOR_INTERVAL_SECS)).await;
        }
    });
}

fn send_notification(app: &AppHandle, title: &str, body: &str) {
    let _ = app
        .notification()
        .builder()
        .title(title)
        .body(body)
        .show();
}
