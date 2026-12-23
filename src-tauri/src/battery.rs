use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use chrono::Utc;
use serde::{Deserialize, Serialize};

use crate::cmd_util;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LiveBatterySnapshot {
    pub has_battery: bool,
    pub percent: u8,
    pub power_online: bool,
    pub state: String, // "charging" | "discharging" | "ac_idle" | "no_battery"
    pub power_watts: f64,
    pub voltage_volts: f64,
    pub remaining_mwh: u32,
    pub full_charge_mwh: u32,
    pub design_capacity_mwh: u32,
    pub health_percent: f64,
    pub cycle_count: u32,
    pub estimated_minutes: Option<u32>,
    pub active_power_scheme: String,
    pub timestamp_ms: i64,
}

#[derive(Default)]
struct RawBatteryMetrics {
    has_battery: bool,
    percent: u8,
    power_online: bool,
    state: String,
    power_watts: f64,
    voltage_volts: f64,
    remaining_mwh: u32,
    full_charge_mwh: u32,
    design_capacity_mwh: u32,
    health_percent: f64,
    cycle_count: u32,
    estimated_minutes: Option<u32>,
}

static POWER_SCHEME_CACHE: OnceLock<Mutex<(String, Instant)>> = OnceLock::new();

/// 主动失效当前电源计划缓存（在切换电源方案后调用，确保前端立即拿到最新方案名）。
pub fn invalidate_power_scheme_cache() {
    if let Some(cache) = POWER_SCHEME_CACHE.get() {
        if let Ok(mut guard) = cache.lock() {
            guard.0.clear();
            guard.1 = Instant::now()
                .checked_sub(Duration::from_secs(60))
                .unwrap_or_else(Instant::now);
        }
    }
}

/// 获取当前激活的电源计划名称（带 15 秒内存缓存，避免高频轮询产生子进程开销）。
pub async fn get_active_power_scheme() -> String {
    let cache = POWER_SCHEME_CACHE.get_or_init(|| {
        Mutex::new((
            String::new(),
            Instant::now()
                .checked_sub(Duration::from_secs(60))
                .unwrap_or_else(Instant::now),
        ))
    });

    if let Ok(guard) = cache.lock() {
        if !guard.0.is_empty() && guard.1.elapsed() < Duration::from_secs(15) {
            return guard.0.clone();
        }
    }

    let scheme = match cmd_util::run_hidden("powercfg", &["/getactivescheme"]).await {
        Ok(out) if out.exit_code == 0 => parse_power_scheme_name(&out.stdout),
        _ => "未知电源计划".to_string(),
    };

    if let Ok(mut guard) = cache.lock() {
        guard.0 = scheme.clone();
        guard.1 = Instant::now();
    }

    scheme
}

fn parse_power_scheme_name(output: &str) -> String {
    if let (Some(start), Some(end)) = (output.rfind('('), output.rfind(')')) {
        if end > start + 1 {
            let name = output[start + 1..end].trim();
            if !name.is_empty() {
                return name.to_string();
            }
        }
    }
    output.trim().to_string()
}

/// 采集实时电池与功耗快照（Win32 IOCTL 优先，失败或无电池时由 GetSystemPowerStatus 兜底）。
pub async fn get_live_battery_snapshot() -> LiveBatterySnapshot {
    let active_power_scheme = get_active_power_scheme().await;
    let metrics = tokio::task::spawn_blocking(query_battery_sync)
        .await
        .unwrap_or_else(|_| query_system_power_fallback());

    LiveBatterySnapshot {
        has_battery: metrics.has_battery,
        percent: metrics.percent,
        power_online: metrics.power_online,
        state: metrics.state,
        power_watts: round2(metrics.power_watts),
        voltage_volts: round2(metrics.voltage_volts),
        remaining_mwh: metrics.remaining_mwh,
        full_charge_mwh: metrics.full_charge_mwh,
        design_capacity_mwh: metrics.design_capacity_mwh,
        health_percent: round1(metrics.health_percent),
        cycle_count: metrics.cycle_count,
        estimated_minutes: metrics.estimated_minutes,
        active_power_scheme,
        timestamp_ms: Utc::now().timestamp_millis(),
    }
}

fn round1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

#[cfg(windows)]
fn query_battery_sync() -> RawBatteryMetrics {
    if let Some(ioctl_metrics) = query_battery_via_ioctl() {
        return ioctl_metrics;
    }
    query_system_power_fallback()
}

#[cfg(not(windows))]
fn query_battery_sync() -> RawBatteryMetrics {
    query_system_power_fallback()
}

#[cfg(windows)]
fn query_battery_via_ioctl() -> Option<RawBatteryMetrics> {
    use std::ffi::c_void;
    use std::mem::{size_of, zeroed};

    use windows::core::PCWSTR;
    use windows::Win32::Devices::DeviceAndDriverInstallation::{
        SetupDiDestroyDeviceInfoList, SetupDiEnumDeviceInterfaces, SetupDiGetClassDevsW,
        SetupDiGetDeviceInterfaceDetailW, DIGCF_DEVICEINTERFACE, DIGCF_PRESENT,
        SP_DEVICE_INTERFACE_DATA, SP_DEVICE_INTERFACE_DETAIL_DATA_W,
    };
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::Storage::FileSystem::{
        CreateFileW, FILE_ATTRIBUTE_NORMAL, FILE_GENERIC_READ, FILE_GENERIC_WRITE, FILE_SHARE_READ,
        FILE_SHARE_WRITE, OPEN_EXISTING,
    };
    use windows::Win32::System::IO::DeviceIoControl;
    use windows::Win32::System::Power::{
        BatteryEstimatedTime, BatteryInformation, BATTERY_CAPACITY_RELATIVE, BATTERY_CHARGING,
        BATTERY_DISCHARGING, BATTERY_INFORMATION, BATTERY_POWER_ON_LINE,
        BATTERY_QUERY_INFORMATION, BATTERY_STATUS, BATTERY_UNKNOWN_CAPACITY, BATTERY_UNKNOWN_RATE,
        BATTERY_UNKNOWN_TIME, BATTERY_UNKNOWN_VOLTAGE, BATTERY_WAIT_STATUS, GUID_DEVICE_BATTERY,
        IOCTL_BATTERY_QUERY_INFORMATION, IOCTL_BATTERY_QUERY_STATUS, IOCTL_BATTERY_QUERY_TAG,
    };

    unsafe {
        let hdev = SetupDiGetClassDevsW(
            Some(&GUID_DEVICE_BATTERY),
            PCWSTR::null(),
            None,
            DIGCF_PRESENT | DIGCF_DEVICEINTERFACE,
        )
        .ok()?;

        let mut found_count = 0u32;
        let mut total_remaining: u64 = 0;
        let mut total_full: u64 = 0;
        let mut total_design: u64 = 0;
        let mut total_power_mw: f64 = 0.0;
        let mut voltage_mv_sum: f64 = 0.0;
        let mut voltage_samples: u32 = 0;
        let mut max_cycle_count: u32 = 0;
        let mut any_power_online = false;
        let mut any_charging = false;
        let mut any_discharging = false;
        let mut estimated_seconds: Option<u32> = None;

        let mut idx: u32 = 0;
        loop {
            let mut did: SP_DEVICE_INTERFACE_DATA = zeroed();
            did.cbSize = size_of::<SP_DEVICE_INTERFACE_DATA>() as u32;

            if SetupDiEnumDeviceInterfaces(
                hdev,
                None,
                &GUID_DEVICE_BATTERY,
                idx,
                &mut did,
            )
            .is_err()
            {
                break;
            }
            idx += 1;

            let mut required_size: u32 = 0;
            let _ = SetupDiGetDeviceInterfaceDetailW(
                hdev,
                &did,
                None,
                0,
                Some(&mut required_size),
                None,
            );
            if required_size == 0 {
                continue;
            }

            let mut buf = vec![0u8; required_size as usize];
            let detail_ptr = buf.as_mut_ptr() as *mut SP_DEVICE_INTERFACE_DETAIL_DATA_W;
            (*detail_ptr).cbSize = size_of::<SP_DEVICE_INTERFACE_DETAIL_DATA_W>() as u32;

            if SetupDiGetDeviceInterfaceDetailW(
                hdev,
                &did,
                Some(detail_ptr),
                required_size,
                None,
                None,
            )
            .is_err()
            {
                continue;
            }

            let device_path_ptr = std::ptr::addr_of!((*detail_ptr).DevicePath) as *const u16;
            let handle = match CreateFileW(
                PCWSTR(device_path_ptr),
                (FILE_GENERIC_READ | FILE_GENERIC_WRITE).0,
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                None,
                OPEN_EXISTING,
                FILE_ATTRIBUTE_NORMAL,
                None,
            ) {
                Ok(h) => h,
                Err(_) => continue,
            };

            let mut wait_timeout: u32 = 0;
            let mut battery_tag: u32 = 0;
            let mut bytes_returned: u32 = 0;

            let tag_ok = DeviceIoControl(
                handle,
                IOCTL_BATTERY_QUERY_TAG,
                Some(&mut wait_timeout as *mut u32 as *const c_void),
                size_of::<u32>() as u32,
                Some(&mut battery_tag as *mut u32 as *mut c_void),
                size_of::<u32>() as u32,
                Some(&mut bytes_returned),
                None,
            )
            .is_ok();

            if !tag_ok || battery_tag == 0 {
                let _ = CloseHandle(handle);
                continue;
            }

            // 1. 查询电池静态信息 (设计容量、满充容量、循环次数)
            let bqi = BATTERY_QUERY_INFORMATION {
                BatteryTag: battery_tag,
                InformationLevel: BatteryInformation,
                AtRate: 0,
            };
            let mut bi: BATTERY_INFORMATION = zeroed();
            let info_ok = DeviceIoControl(
                handle,
                IOCTL_BATTERY_QUERY_INFORMATION,
                Some(&bqi as *const BATTERY_QUERY_INFORMATION as *const c_void),
                size_of::<BATTERY_QUERY_INFORMATION>() as u32,
                Some(&mut bi as *mut BATTERY_INFORMATION as *mut c_void),
                size_of::<BATTERY_INFORMATION>() as u32,
                Some(&mut bytes_returned),
                None,
            )
            .is_ok();

            // 2. 查询电池实时状态 (电压、剩余容量、充放电速率、供电状态)
            let bws = BATTERY_WAIT_STATUS {
                BatteryTag: battery_tag,
                Timeout: 0,
                PowerState: 0,
                LowCapacity: 0,
                HighCapacity: 0,
            };
            let mut bs: BATTERY_STATUS = zeroed();
            let status_ok = DeviceIoControl(
                handle,
                IOCTL_BATTERY_QUERY_STATUS,
                Some(&bws as *const BATTERY_WAIT_STATUS as *const c_void),
                size_of::<BATTERY_WAIT_STATUS>() as u32,
                Some(&mut bs as *mut BATTERY_STATUS as *mut c_void),
                size_of::<BATTERY_STATUS>() as u32,
                Some(&mut bytes_returned),
                None,
            )
            .is_ok();

            if info_ok && status_ok {
                found_count += 1;

                // 若电池仅上报相对容量而非 mWh/mW，则跳过容量与功率累加避免单位失真
                let is_relative = (bi.Capabilities & BATTERY_CAPACITY_RELATIVE) != 0;

                if !is_relative {
                    if bi.DesignedCapacity != BATTERY_UNKNOWN_CAPACITY && bi.DesignedCapacity > 0 {
                        total_design += bi.DesignedCapacity as u64;
                    }
                    if bi.FullChargedCapacity != BATTERY_UNKNOWN_CAPACITY
                        && bi.FullChargedCapacity > 0
                    {
                        total_full += bi.FullChargedCapacity as u64;
                    }
                    if bs.Capacity != BATTERY_UNKNOWN_CAPACITY {
                        total_remaining += bs.Capacity as u64;
                    }
                }
                max_cycle_count = max_cycle_count.max(bi.CycleCount);

                let power_state = bs.PowerState;
                let is_online = (power_state & BATTERY_POWER_ON_LINE) != 0;
                let is_charging = (power_state & BATTERY_CHARGING) != 0;
                let is_discharging = (power_state & BATTERY_DISCHARGING) != 0;

                any_power_online |= is_online;
                any_charging |= is_charging;
                any_discharging |= is_discharging;

                if bs.Voltage != BATTERY_UNKNOWN_VOLTAGE && bs.Voltage > 0 {
                    voltage_mv_sum += bs.Voltage as f64;
                    voltage_samples += 1;
                }

                if !is_relative && bs.Rate != BATTERY_UNKNOWN_RATE as i32 {
                    let mut rate = bs.Rate as f64;
                    if is_charging {
                        rate = rate.abs();
                    } else if is_discharging {
                        rate = -rate.abs();
                    } else if is_online && rate.abs() < 150.0 {
                        // 满电或插电待机时的微弱电流抖动归零
                        rate = 0.0;
                    }
                    total_power_mw += rate;
                }

                // 3. 仅在放电状态下查询 BatteryEstimatedTime（MSDN 规定 AtRate 需 <= 0）
                if is_discharging {
                    let at_rate: u32 = if !is_relative
                        && bs.Rate != BATTERY_UNKNOWN_RATE as i32
                        && bs.Rate != 0
                    {
                        (-bs.Rate.abs()) as u32
                    } else {
                        0
                    };
                    let est_query = BATTERY_QUERY_INFORMATION {
                        BatteryTag: battery_tag,
                        InformationLevel: BatteryEstimatedTime,
                        AtRate: at_rate,
                    };
                    let mut est_secs: u32 = BATTERY_UNKNOWN_TIME;
                    if DeviceIoControl(
                        handle,
                        IOCTL_BATTERY_QUERY_INFORMATION,
                        Some(&est_query as *const BATTERY_QUERY_INFORMATION as *const c_void),
                        size_of::<BATTERY_QUERY_INFORMATION>() as u32,
                        Some(&mut est_secs as *mut u32 as *mut c_void),
                        size_of::<u32>() as u32,
                        Some(&mut bytes_returned),
                        None,
                    )
                    .is_ok()
                        && est_secs != BATTERY_UNKNOWN_TIME
                        && est_secs > 0
                    {
                        estimated_seconds =
                            Some(estimated_seconds.unwrap_or(0).saturating_add(est_secs));
                    }
                }
            }

            let _ = CloseHandle(handle);
        }

        let _ = SetupDiDestroyDeviceInfoList(hdev);

        if found_count == 0 {
            return None;
        }

        let fallback = query_system_power_fallback();

        let percent = if total_full > 0 {
            ((total_remaining as f64 / total_full as f64) * 100.0)
                .round()
                .clamp(0.0, 100.0) as u8
        } else {
            fallback.percent
        };

        let health_percent = if total_design > 0 {
            ((total_full as f64 / total_design as f64) * 100.0).clamp(0.0, 120.0)
        } else {
            0.0
        };

        let state = if any_charging {
            "charging"
        } else if any_discharging {
            "discharging"
        } else if any_power_online {
            "ac_idle"
        } else if fallback.power_online {
            "ac_idle"
        } else {
            "discharging"
        }
        .to_string();

        let mut power_watts = total_power_mw / 1000.0;
        if state == "ac_idle" || power_watts.abs() < 0.05 {
            power_watts = 0.0;
        }

        let voltage_volts = if voltage_samples > 0 {
            (voltage_mv_sum / voltage_samples as f64) / 1000.0
        } else {
            0.0
        };

        // 放电时优先使用系统预估，否则按容量/功率兜底；充电时按剩余待充容量/充电功率估算充满时长
        let estimated_minutes = if state == "charging" {
            if total_full > total_remaining && total_power_mw > 500.0 {
                let mins = (((total_full - total_remaining) as f64 / total_power_mw) * 60.0)
                    .round() as u32;
                if mins > 0 && mins <= 60 * 24 {
                    Some(mins)
                } else {
                    None
                }
            } else {
                None
            }
        } else if state == "discharging" {
            estimated_seconds
                .map(|s| s / 60)
                .or(fallback.estimated_minutes)
                .or_else(|| {
                    if total_remaining > 0 && total_power_mw < -500.0 {
                        let mins = ((total_remaining as f64 / total_power_mw.abs()) * 60.0)
                            .round() as u32;
                        if mins > 0 && mins <= 60 * 72 {
                            Some(mins)
                        } else {
                            None
                        }
                    } else {
                        None
                    }
                })
        } else {
            None
        };

        Some(RawBatteryMetrics {
            has_battery: true,
            percent,
            power_online: any_power_online || fallback.power_online,
            state,
            power_watts,
            voltage_volts,
            remaining_mwh: total_remaining.min(u32::MAX as u64) as u32,
            full_charge_mwh: total_full.min(u32::MAX as u64) as u32,
            design_capacity_mwh: total_design.min(u32::MAX as u64) as u32,
            health_percent,
            cycle_count: max_cycle_count,
            estimated_minutes,
        })
    }
}

#[cfg(windows)]
fn query_system_power_fallback() -> RawBatteryMetrics {
    use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};

    let mut sps = SYSTEM_POWER_STATUS::default();
    let ok = unsafe { GetSystemPowerStatus(&mut sps).is_ok() };
    if !ok {
        return RawBatteryMetrics {
            has_battery: false,
            state: "no_battery".to_string(),
            ..Default::default()
        };
    }

    let no_battery = (sps.BatteryFlag & 128) != 0 || sps.BatteryFlag == 255;
    let power_online = sps.ACLineStatus == 1;
    let is_charging = (sps.BatteryFlag & 8) != 0;

    let state = if no_battery {
        "no_battery"
    } else if is_charging {
        "charging"
    } else if power_online {
        "ac_idle"
    } else {
        "discharging"
    }
    .to_string();

    let percent = if sps.BatteryLifePercent <= 100 {
        sps.BatteryLifePercent
    } else {
        0
    };

    let estimated_minutes = if sps.BatteryLifeTime != u32::MAX && sps.BatteryLifeTime > 0 {
        Some(sps.BatteryLifeTime / 60)
    } else {
        None
    };

    RawBatteryMetrics {
        has_battery: !no_battery,
        percent,
        power_online,
        state,
        estimated_minutes,
        ..Default::default()
    }
}

#[cfg(not(windows))]
fn query_system_power_fallback() -> RawBatteryMetrics {
    RawBatteryMetrics {
        has_battery: false,
        state: "no_battery".to_string(),
        ..Default::default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_power_scheme_name() {
        assert_eq!(
            parse_power_scheme_name("电源方案 GUID: 381b4222-f694-41f0-9685-ff5bb260df2e  (平衡)\r\n"),
            "平衡"
        );
        assert_eq!(
            parse_power_scheme_name("Power Scheme GUID: 381b4222-f694-41f0-9685-ff5bb260df2e  (Balanced)"),
            "Balanced"
        );
    }
}
