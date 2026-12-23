use std::collections::HashMap;

use chrono::{DateTime, Utc};
use quick_xml::events::Event;
use quick_xml::Reader;
use serde::Serialize;

use crate::battery_report::{decode_xml_bytes, parse_iso8601_duration_secs, BatteryUsagePoint};
use crate::offender_dict::{translate_offender_name, translate_wake_source};

#[derive(Debug, Clone, Serialize)]
pub struct SleepCapabilities {
    pub supports_s0ix: bool,
    pub supports_s3: bool,
    pub supports_hibernate: bool,
    pub active_mode: String, // "s0ix" | "s3" | "unknown"
}

#[derive(Debug, Clone, Serialize)]
pub struct SleepOffender {
    pub name: String,
    pub friendly_name: String,
    pub category: String,
    pub active_percent: Option<f64>,
    pub hit_count: u32,
    pub advice: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct SleepSession {
    pub id: String,
    pub start_time: String,
    pub end_time: String,
    pub duration_secs: u64,
    pub mode: String, // "s0ix" | "s3" | "hibernate"
    pub sleep_reason: String,
    pub wake_source: String,
    pub wake_source_friendly: String,
    pub wake_advice: String,
    pub energy_drain_mwh: Option<i64>,
    pub drain_percent: Option<f64>,
    pub drain_rate_per_hour: Option<f64>,
    pub drips_percent: Option<f64>,
    pub bios_init_ms: Option<u64>,
    pub driver_init_ms: Option<u64>,
    pub wake_duration_ms: Option<u64>,
    pub is_abnormal: bool,
    pub offenders: Vec<SleepOffender>,
}

#[derive(Debug, Clone, Serialize)]
pub struct WakeDevice {
    pub name: String,
    pub friendly_name: String,
    pub advice: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct SleepDiagnosticsData {
    pub capabilities: SleepCapabilities,
    pub requires_elevation_for_s0ix: bool,
    pub source_kind: String,
    pub sessions: Vec<SleepSession>,
    pub top_offenders: Vec<SleepOffender>,
    pub wake_armed_devices: Vec<WakeDevice>,
    pub wake_timers: Vec<String>,
    pub summary_notice: Option<String>,
}

fn round1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

fn local_name_str(name: &[u8]) -> &str {
    let s = std::str::from_utf8(name).unwrap_or("");
    match s.rsplit_once(':') {
        Some((_, local)) => local,
        None => s,
    }
}

fn read_attrs(e: &quick_xml::events::BytesStart<'_>) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for attr in e.attributes().flatten() {
        let key = local_name_str(attr.key.as_ref()).to_string();
        if let Ok(val) = attr.unescape_value() {
            map.insert(key, val.into_owned());
        }
    }
    map
}

/// Parse Chinese or English output of `powercfg /a`.
pub fn parse_powercfg_a(output: &str) -> SleepCapabilities {
    let mut in_available = false;
    let mut supports_s0ix = false;
    let mut supports_s3 = false;
    let mut supports_hibernate = false;

    for raw_line in output.lines() {
        let trimmed = raw_line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let lower = trimmed.to_ascii_lowercase();

        // Detect transition into "unavailable" section first (must check before "available").
        if lower.contains("not available on this system")
            || trimmed.contains("没有以下睡眠状态")
            || trimmed.contains("不可用")
                && (trimmed.contains("睡眠状态") || trimmed.contains("以下"))
        {
            in_available = false;
            continue;
        }

        if lower.contains("available on this system")
            || trimmed.contains("有以下睡眠状态")
        {
            in_available = true;
            continue;
        }

        if !in_available {
            continue;
        }

        if lower.contains("s0")
            && (lower.contains("low power idle")
                || lower.contains("standby (s0")
                || trimmed.contains("低电量待机")
                || trimmed.contains("待机(s0")
                || trimmed.contains("待机 (s0"))
        {
            supports_s0ix = true;
        } else if lower.contains("(s3)") || lower.contains("（s3）") {
            supports_s3 = true;
        } else if (lower.contains("hibernate") || trimmed.contains("休眠"))
            && !lower.contains("hybrid")
            && !trimmed.contains("混合")
            && !lower.contains("fast startup")
            && !trimmed.contains("快速启动")
        {
            supports_hibernate = true;
        }
    }

    let active_mode = if supports_s0ix {
        "s0ix".to_string()
    } else if supports_s3 {
        "s3".to_string()
    } else {
        "unknown".to_string()
    };

    SleepCapabilities {
        supports_s0ix,
        supports_s3,
        supports_hibernate,
        active_mode,
    }
}

/// Detect system sleep capabilities by running `powercfg /a`.
pub async fn detect_sleep_capabilities() -> SleepCapabilities {
    match crate::cmd_util::run_hidden("powercfg", &["/a"]).await {
        Ok(out) => parse_powercfg_a(&out.stdout),
        Err(_) => SleepCapabilities {
            supports_s0ix: false,
            supports_s3: false,
            supports_hibernate: false,
            active_mode: "unknown".to_string(),
        },
    }
}

async fn collect_wake_armed_devices() -> Vec<WakeDevice> {
    let Ok(out) = crate::cmd_util::run_hidden("powercfg", &["/devicequery", "wake_armed"]).await
    else {
        return Vec::new();
    };
    if out.exit_code != 0 {
        return Vec::new();
    }
    parse_wake_armed_output(&out.stdout)
}

pub fn parse_wake_armed_output(output: &str) -> Vec<WakeDevice> {
    let mut devices = Vec::new();
    for line in output.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let lower = trimmed.to_ascii_lowercase();
        if lower == "none" || trimmed == "无" || trimmed == "无。" {
            continue;
        }
        let translated = translate_offender_name(trimmed);
        devices.push(WakeDevice {
            name: trimmed.to_string(),
            friendly_name: translated.friendly_name,
            advice: translated.advice,
        });
    }
    devices
}

async fn collect_wake_timers(is_elevated: bool) -> Vec<String> {
    if !is_elevated {
        return Vec::new();
    }
    let Ok(out) = crate::cmd_util::run_hidden("powercfg", &["/waketimers"]).await else {
        return Vec::new();
    };
    if out.exit_code != 0 {
        return Vec::new();
    }
    parse_wake_timers_output(&out.stdout)
}

pub fn parse_wake_timers_output(output: &str) -> Vec<String> {
    let trimmed_all = output.trim();
    if trimmed_all.is_empty() {
        return Vec::new();
    }
    let lower_all = trimmed_all.to_ascii_lowercase();
    if lower_all.contains("there are no active wake timers")
        || trimmed_all.contains("没有活动的唤醒计时器")
        || trimmed_all.contains("需要管理员权限")
        || lower_all.contains("requires administrator")
    {
        return Vec::new();
    }

    let mut timers = Vec::new();
    let mut current = Vec::new();
    for line in output.lines() {
        let t = line.trim();
        if t.is_empty() {
            if !current.is_empty() {
                timers.push(current.join(" | "));
                current.clear();
            }
        } else {
            current.push(t.to_string());
        }
    }
    if !current.is_empty() {
        timers.push(current.join(" | "));
    }
    timers
}

fn translate_kernel_sleep_reason(reason: u32) -> &'static str {
    match reason {
        0 => "应用程序或系统空闲超时",
        1 => "系统空闲超时",
        2 => "按下电源/睡眠键",
        3 => "电池电量严重不足",
        4 => "合上屏幕盖",
        5 => "温度保护策略",
        6 => "系统关机/休眠策略",
        7 => "系统状态自动转换",
        _ => "系统睡眠触发",
    }
}

fn translate_sleepstudy_reason(reason: &str) -> String {
    let trimmed = reason.trim();
    if trimmed.is_empty() {
        return "现代待机".to_string();
    }
    match trimmed {
        "0" => "未知原因".to_string(),
        "1" => "电源键".to_string(),
        "2" => "应用程序/系统触发".to_string(),
        "4" => "系统空闲超时".to_string(),
        "5" => "合上屏幕盖".to_string(),
        "8" => "电池低电量".to_string(),
        "15" => "电源键/合盖".to_string(),
        "25" => "屏幕关闭自动进入".to_string(),
        "32" => "远程/定时唤醒".to_string(),
        _ => {
            let lower = trimmed.to_ascii_lowercase();
            if lower.contains("lid") {
                "合上屏幕盖".to_string()
            } else if lower.contains("idle") {
                "系统空闲超时".to_string()
            } else if lower.contains("power button") || lower.contains("button") {
                "电源键触发".to_string()
            } else if lower.contains("battery") {
                "电池低电量触发".to_string()
            } else {
                trimmed.to_string()
            }
        }
    }
}

#[derive(Debug, Clone)]
struct RawEvent {
    provider: String,
    event_id: u32,
    record_id: String,
    time_created: String,
    data: HashMap<String, String>,
}

/// Parse XML output from `wevtutil qe System ... /f:xml`.
/// Note: `wevtutil` outputs concatenated `<Event ...>...</Event>` elements without a wrapper root.
pub fn parse_s3_events_xml(raw_xml: &str) -> Result<Vec<SleepSession>, String> {
    let trimmed = raw_xml.trim_start_matches('\u{feff}').trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }

    let wrapped = format!("<Events>{}</Events>", trimmed);
    let mut reader = Reader::from_str(&wrapped);
    reader.config_mut().trim_text(true);

    let mut events: Vec<RawEvent> = Vec::new();
    let mut current: Option<RawEvent> = None;
    let mut in_event_id = false;
    let mut in_record_id = false;
    let mut current_data_name: Option<String> = None;

    let mut buf = Vec::new();
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) => {
                let qname = e.name();
                let tag = local_name_str(qname.as_ref());
                match tag {
                    "Event" => {
                        current = Some(RawEvent {
                            provider: String::new(),
                            event_id: 0,
                            record_id: String::new(),
                            time_created: String::new(),
                            data: HashMap::new(),
                        });
                    }
                    "Provider" => {
                        if let Some(ref mut ev) = current {
                            let attrs = read_attrs(e);
                            if let Some(name) = attrs.get("Name") {
                                ev.provider = name.clone();
                            }
                        }
                    }
                    "TimeCreated" => {
                        if let Some(ref mut ev) = current {
                            let attrs = read_attrs(e);
                            if let Some(ts) = attrs.get("SystemTime") {
                                ev.time_created = ts.clone();
                            }
                        }
                    }
                    "EventID" => in_event_id = true,
                    "EventRecordID" => in_record_id = true,
                    "Data" => {
                        let attrs = read_attrs(e);
                        current_data_name = attrs.get("Name").cloned();
                    }
                    _ => {}
                }
            }
            Ok(Event::Empty(ref e)) => {
                let qname = e.name();
                let tag = local_name_str(qname.as_ref());
                if let Some(ref mut ev) = current {
                    match tag {
                        "Provider" => {
                            let attrs = read_attrs(e);
                            if let Some(name) = attrs.get("Name") {
                                ev.provider = name.clone();
                            }
                        }
                        "TimeCreated" => {
                            let attrs = read_attrs(e);
                            if let Some(ts) = attrs.get("SystemTime") {
                                ev.time_created = ts.clone();
                            }
                        }
                        "Data" => {
                            let attrs = read_attrs(e);
                            if let Some(name) = attrs.get("Name") {
                                ev.data.insert(name.clone(), String::new());
                            }
                        }
                        _ => {}
                    }
                }
            }
            Ok(Event::Text(e)) => {
                let text = e.unescape().map(|c| c.into_owned()).unwrap_or_default();
                if let Some(ref mut ev) = current {
                    if in_event_id {
                        ev.event_id = text.trim().parse().unwrap_or(0);
                    } else if in_record_id {
                        ev.record_id = text.trim().to_string();
                    } else if let Some(ref data_key) = current_data_name {
                        ev.data.insert(data_key.clone(), text.trim().to_string());
                    }
                }
            }
            Ok(Event::End(ref e)) => {
                let qname = e.name();
                let tag = local_name_str(qname.as_ref());
                match tag {
                    "Event" => {
                        if let Some(ev) = current.take() {
                            events.push(ev);
                        }
                    }
                    "EventID" => in_event_id = false,
                    "EventRecordID" => in_record_id = false,
                    "Data" => current_data_name = None,
                    _ => {}
                }
            }
            Ok(Event::Eof) => break,
            Err(err) => return Err(format!("解析系统电源事件日志 XML 失败: {}", err)),
            _ => {}
        }
        buf.clear();
    }

    // Collect Kernel-Power Event 42 entries to enrich sleep_reason for Power-Troubleshooter Event 1.
    let mut kp42_entries: Vec<(i64, u32)> = Vec::new();
    for ev in &events {
        if ev.provider == "Microsoft-Windows-Kernel-Power" && ev.event_id == 42 {
            if let Some(ts) = parse_rfc3339_epoch(&ev.time_created) {
                let reason = ev
                    .data
                    .get("Reason")
                    .and_then(|v| v.parse::<u32>().ok())
                    .unwrap_or(0);
                kp42_entries.push((ts, reason));
            }
        }
    }

    let mut sessions: Vec<SleepSession> = Vec::new();
    for ev in &events {
        if ev.provider != "Microsoft-Windows-Power-Troubleshooter" || ev.event_id != 1 {
            continue;
        }
        let sleep_time = ev
            .data
            .get("SleepTime")
            .cloned()
            .unwrap_or_else(|| ev.time_created.clone());
        let wake_time = ev
            .data
            .get("WakeTime")
            .cloned()
            .unwrap_or_else(|| ev.time_created.clone());

        let start_epoch = parse_rfc3339_epoch(&sleep_time);
        let end_epoch = parse_rfc3339_epoch(&wake_time);
        let duration_secs = match (start_epoch, end_epoch) {
            (Some(s), Some(e)) if e >= s => (e - s) as u64,
            _ => ev
                .data
                .get("SleepDuration")
                .and_then(|v| v.parse::<u64>().ok())
                .map(|ms| ms / 1000)
                .unwrap_or(0),
        };

        let target_state = ev
            .data
            .get("TargetState")
            .and_then(|v| v.parse::<u32>().ok())
            .unwrap_or(4);
        let mode = match target_state {
            5 => "hibernate".to_string(),
            _ => "s3".to_string(),
        };

        // Match nearest Kernel-Power 42 event within ±30s of SleepTime.
        let sleep_reason = start_epoch
            .and_then(|st| {
                kp42_entries
                    .iter()
                    .filter(|(t, _)| (*t - st).abs() <= 30)
                    .min_by_key(|(t, _)| (*t - st).abs())
                    .map(|(_, r)| translate_kernel_sleep_reason(*r).to_string())
            })
            .unwrap_or_else(|| "系统睡眠".to_string());

        let wake_source_type = ev
            .data
            .get("WakeSourceType")
            .and_then(|v| v.parse::<u32>().ok())
            .unwrap_or(0);
        let raw_wake_text = ev
            .data
            .get("WakeSourceText")
            .map(|s| s.as_str())
            .unwrap_or("");
        let wake_timer_owner = ev
            .data
            .get("WakeTimerOwner")
            .map(|s| s.as_str())
            .unwrap_or("");

        let effective_raw = if !raw_wake_text.trim().is_empty() {
            raw_wake_text.trim()
        } else if !wake_timer_owner.trim().is_empty() {
            wake_timer_owner.trim()
        } else {
            ""
        };

        let translated = translate_wake_source(wake_source_type, effective_raw);
        let bios_init_ms = ev
            .data
            .get("BiosInitDuration")
            .and_then(|v| v.parse::<u64>().ok());
        let driver_init_ms = ev
            .data
            .get("DriverInitDuration")
            .and_then(|v| v.parse::<u64>().ok());
        let wake_duration_ms = ev
            .data
            .get("WakeDuration")
            .and_then(|v| v.parse::<u64>().ok());

        let mut offenders = Vec::new();
        if translated.category != "user" {
            offenders.push(SleepOffender {
                name: translated.raw_name.clone(),
                friendly_name: translated.friendly_name.clone(),
                category: translated.category.clone(),
                active_percent: None,
                hit_count: 1,
                advice: translated.advice.clone(),
            });
        }

        let is_abnormal = (translated.category != "user" && duration_secs < 1800)
            || wake_duration_ms.map(|w| w > 10_000).unwrap_or(false);

        let id = if !ev.record_id.is_empty() {
            format!("s3-{}", ev.record_id)
        } else {
            format!("s3-{}", sessions.len() + 1)
        };

        sessions.push(SleepSession {
            id,
            start_time: sleep_time,
            end_time: wake_time,
            duration_secs,
            mode,
            sleep_reason,
            wake_source: translated.raw_name,
            wake_source_friendly: translated.friendly_name,
            wake_advice: translated.advice,
            energy_drain_mwh: None,
            drain_percent: None,
            drain_rate_per_hour: None,
            drips_percent: None,
            bios_init_ms,
            driver_init_ms,
            wake_duration_ms,
            is_abnormal,
            offenders,
        });
    }

    Ok(sessions)
}

fn parse_rfc3339_epoch(ts: &str) -> Option<i64> {
    DateTime::parse_from_rfc3339(ts.trim())
        .ok()
        .map(|dt| dt.with_timezone(&Utc).timestamp())
}

/// Correlate S3 sessions with `Suspend` segments from `battery_report.rs` to estimate energy drain.
pub fn correlate_s3_battery_drain(
    sessions: &mut [SleepSession],
    usage_entries: &[BatteryUsagePoint],
) {
    let suspends: Vec<(i64, &BatteryUsagePoint)> = usage_entries
        .iter()
        .filter(|u| u.entry_type.eq_ignore_ascii_case("Suspend"))
        .filter_map(|u| parse_rfc3339_epoch(&u.timestamp).map(|t| (t, u)))
        .collect();

    if suspends.is_empty() {
        return;
    }

    for session in sessions.iter_mut() {
        let Some(start_ts) = parse_rfc3339_epoch(&session.start_time) else {
            continue;
        };
        let end_ts = parse_rfc3339_epoch(&session.end_time)
            .unwrap_or(start_ts + session.duration_secs as i64);

        // Find a Suspend usage entry whose start is within ±180s or overlaps substantially.
        let matched = suspends
            .iter()
            .filter(|(s_ts, u)| {
                let s_end = *s_ts + u.duration_secs as i64;
                (*s_ts - start_ts).abs() <= 180
                    || (s_ts <= &end_ts && s_end >= start_ts && (s_end - end_ts).abs() <= 180)
            })
            .min_by_key(|(s_ts, _)| (*s_ts - start_ts).abs());

        if let Some((_, u)) = matched {
            // Positive discharge_mwh means battery drained; negative means charged while asleep.
            let drain_mwh = u.discharge_mwh;
            session.energy_drain_mwh = Some(drain_mwh);

            if u.full_charge_mwh > 0 && drain_mwh > 0 {
                let drain_pct = round2((drain_mwh as f64 / u.full_charge_mwh as f64) * 100.0);
                session.drain_percent = Some(drain_pct);

                let hours = (session.duration_secs.max(u.duration_secs) as f64) / 3600.0;
                if hours >= 0.05 {
                    let rate = round2(drain_pct / hours);
                    session.drain_rate_per_hour = Some(rate);
                    if rate > 2.5 {
                        session.is_abnormal = true;
                    }
                }
            } else {
                session.drain_percent = Some(0.0);
                session.drain_rate_per_hour = Some(0.0);
            }
        }
    }
}

fn aggregate_top_offenders(sessions: &[SleepSession]) -> Vec<SleepOffender> {
    struct Acc {
        name: String,
        friendly_name: String,
        category: String,
        advice: String,
        hit_count: u32,
        pct_sum: f64,
        pct_count: u32,
    }

    let mut map: HashMap<String, Acc> = HashMap::new();
    for s in sessions {
        for off in &s.offenders {
            let key = format!("{}|{}", off.category, off.friendly_name);
            let entry = map.entry(key).or_insert_with(|| Acc {
                name: off.name.clone(),
                friendly_name: off.friendly_name.clone(),
                category: off.category.clone(),
                advice: off.advice.clone(),
                hit_count: 0,
                pct_sum: 0.0,
                pct_count: 0,
            });
            entry.hit_count += off.hit_count.max(1);
            if let Some(pct) = off.active_percent {
                entry.pct_sum += pct;
                entry.pct_count += 1;
            }
        }
    }

    let mut list: Vec<SleepOffender> = map
        .into_values()
        .map(|acc| SleepOffender {
            name: acc.name,
            friendly_name: acc.friendly_name,
            category: acc.category,
            active_percent: if acc.pct_count > 0 {
                Some(round1(acc.pct_sum / acc.pct_count as f64))
            } else {
                None
            },
            hit_count: acc.hit_count,
            advice: acc.advice,
        })
        .collect();

    list.sort_by(|a, b| {
        b.hit_count.cmp(&a.hit_count).then_with(|| {
            b.active_percent
                .unwrap_or(0.0)
                .partial_cmp(&a.active_percent.unwrap_or(0.0))
                .unwrap_or(std::cmp::Ordering::Equal)
        })
    });
    list.truncate(12);
    list
}

fn parse_duration_attr(val: &str) -> u64 {
    let trimmed = val.trim();
    if trimmed.starts_with('P') {
        return parse_iso8601_duration_secs(trimmed).unwrap_or(0);
    }
    if let Ok(n) = trimmed.parse::<u64>() {
        // SleepStudy XML commonly stores Duration in 100ns ticks (>= 10_000_000 for 1s),
        // while synthetic/older exports may store seconds directly.
        if n >= 10_000_000 {
            return n / 10_000_000;
        }
        return n;
    }
    0
}

/// Parse Windows Modern Standby `powercfg /sleepstudy /xml` content (also supports external XML import).
pub fn parse_sleepstudy_xml_content(xml: &str) -> Result<SleepDiagnosticsData, String> {
    let cleaned = xml.trim_start_matches('\u{feff}').trim();
    if cleaned.is_empty() {
        return Err("SleepStudy XML 内容为空".to_string());
    }

    let mut reader = Reader::from_str(cleaned);
    reader.config_mut().trim_text(true);

    let mut sessions: Vec<SleepSession> = Vec::new();
    let mut current_session: Option<SleepSession> = None;
    let mut current_duration_ticks: u64 = 0;
    let mut found_valid_root = false;

    let mut buf = Vec::new();
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) => {
                let qname = e.name();
                let tag = local_name_str(qname.as_ref());
                match tag {
                    "SleepStudyReport" | "SystemPowerReport" | "EnergyReport" | "SleepStudy" => {
                        found_valid_root = true;
                    }
                    "ScenarioInstance" | "CsSession" | "SleepSession" => {
                        found_valid_root = true;
                        let attrs = read_attrs(e);
                        let (sess, ticks) = build_s0ix_session(&attrs, sessions.len() + 1);
                        current_session = Some(sess);
                        current_duration_ticks = ticks;
                    }
                    "Offender" | "TopOffender" | "Blocker" => {
                        if let Some(ref mut sess) = current_session {
                            let attrs = read_attrs(e);
                            if let Some(off) =
                                parse_s0ix_offender(&attrs, current_duration_ticks, sess.duration_secs)
                            {
                                sess.offenders.push(off);
                            }
                        }
                    }
                    _ => {}
                }
            }
            Ok(Event::Empty(ref e)) => {
                let qname = e.name();
                let tag = local_name_str(qname.as_ref());
                match tag {
                    "ScenarioInstance" | "CsSession" | "SleepSession" => {
                        found_valid_root = true;
                        let attrs = read_attrs(e);
                        let (sess, _) = build_s0ix_session(&attrs, sessions.len() + 1);
                        sessions.push(sess);
                    }
                    "Offender" | "TopOffender" | "Blocker" => {
                        if let Some(ref mut sess) = current_session {
                            let attrs = read_attrs(e);
                            if let Some(off) =
                                parse_s0ix_offender(&attrs, current_duration_ticks, sess.duration_secs)
                            {
                                sess.offenders.push(off);
                            }
                        }
                    }
                    _ => {}
                }
            }
            Ok(Event::End(ref e)) => {
                let qname = e.name();
                let tag = local_name_str(qname.as_ref());
                if matches!(tag, "ScenarioInstance" | "CsSession" | "SleepSession") {
                    if let Some(mut sess) = current_session.take() {
                        // Sort session offenders by active_percent descending.
                        sess.offenders.sort_by(|a, b| {
                            b.active_percent
                                .unwrap_or(0.0)
                                .partial_cmp(&a.active_percent.unwrap_or(0.0))
                                .unwrap_or(std::cmp::Ordering::Equal)
                        });
                        sessions.push(sess);
                    }
                    current_duration_ticks = 0;
                }
            }
            Ok(Event::Eof) => break,
            Err(err) => return Err(format!("解析 SleepStudy XML 失败: {}", err)),
            _ => {}
        }
        buf.clear();
    }

    if !found_valid_root {
        return Err(
            "无效的 SleepStudy XML：未找到 <SleepStudyReport> 或 <ScenarioInstance> 节点"
                .to_string(),
        );
    }

    // Most recent sessions first.
    sessions.sort_by(|a, b| b.start_time.cmp(&a.start_time));
    let top_offenders = aggregate_top_offenders(&sessions);

    Ok(SleepDiagnosticsData {
        capabilities: SleepCapabilities {
            supports_s0ix: true,
            supports_s3: false,
            supports_hibernate: false,
            active_mode: "s0ix".to_string(),
        },
        requires_elevation_for_s0ix: false,
        source_kind: "imported_sleepstudy".to_string(),
        sessions,
        top_offenders,
        wake_armed_devices: Vec::new(),
        wake_timers: Vec::new(),
        summary_notice: None,
    })
}

fn build_s0ix_session(attrs: &HashMap<String, String>, index: usize) -> (SleepSession, u64) {
    let id = attrs
        .get("Id")
        .or_else(|| attrs.get("SessionId"))
        .map(|s| format!("s0ix-{}", s))
        .unwrap_or_else(|| format!("s0ix-{}", index));

    let start_time = attrs
        .get("EntryTimestamp")
        .or_else(|| attrs.get("StartTime"))
        .or_else(|| attrs.get("EntryTimestampLocal"))
        .cloned()
        .unwrap_or_default();

    let raw_duration = attrs
        .get("Duration")
        .or_else(|| attrs.get("DurationSeconds"))
        .map(|s| s.as_str())
        .unwrap_or("0");
    let raw_duration_num = raw_duration.trim().parse::<u64>().unwrap_or(0);
    let duration_secs = parse_duration_attr(raw_duration);

    let end_time = attrs
        .get("ExitTimestamp")
        .or_else(|| attrs.get("EndTime"))
        .cloned()
        .unwrap_or_else(|| {
            if let Some(start_dt) = DateTime::parse_from_rfc3339(start_time.trim()).ok() {
                (start_dt.with_timezone(&Utc)
                    + chrono::Duration::seconds(duration_secs as i64))
                .to_rfc3339()
            } else {
                start_time.clone()
            }
        });

    let sleep_reason = attrs
        .get("EntryReason")
        .map(|s| translate_sleepstudy_reason(s))
        .unwrap_or_else(|| "现代待机（Modern Standby）".to_string());

    let raw_exit = attrs
        .get("ExitReason")
        .or_else(|| attrs.get("WakeSource"))
        .map(|s| s.as_str())
        .unwrap_or("");
    let translated_exit = if raw_exit.trim().is_empty() {
        translate_wake_source(0, "")
    } else if let Ok(code) = raw_exit.trim().parse::<u32>() {
        translate_wake_source(code, "")
    } else {
        translate_offender_name(raw_exit)
    };

    // Energy drain: Windows SleepStudy EnergyChange is negative when discharging (e.g. -2500 mWh)
    // and positive when charging while asleep (e.g. +5000 mWh). Negate it so positive = drain, negative = charge.
    let energy_drain_mwh = if let Some(change) = attrs
        .get("EnergyChange")
        .and_then(|v| v.trim().parse::<i64>().ok())
    {
        Some(-change)
    } else if let Some(drain) = attrs
        .get("EnergyDrainMwh")
        .and_then(|v| v.trim().parse::<i64>().ok())
    {
        Some(drain)
    } else if let (Some(start_cap), Some(end_cap)) = (
        attrs
            .get("BatteryRemainingAtStart")
            .and_then(|v| v.trim().parse::<i64>().ok()),
        attrs
            .get("BatteryRemainingAtEnd")
            .and_then(|v| v.trim().parse::<i64>().ok()),
    ) {
        Some(start_cap - end_cap)
    } else {
        None
    };

    let full_cap = attrs
        .get("FullChargeCapacity")
        .or_else(|| attrs.get("BatteryFullChargeCapacity"))
        .or_else(|| attrs.get("DesignCapacity"))
        .and_then(|v| v.trim().parse::<f64>().ok())
        .filter(|&v| v > 0.0);

    let drain_percent = if let Some(pct) = attrs
        .get("DrainPercent")
        .and_then(|v| v.trim().parse::<f64>().ok())
    {
        Some(round2(pct.max(0.0)))
    } else if let (Some(drain), Some(cap)) = (energy_drain_mwh, full_cap) {
        if drain > 0 {
            Some(round2((drain as f64 / cap) * 100.0))
        } else {
            Some(0.0)
        }
    } else {
        None
    };

    let drain_rate_per_hour = if let Some(pct) = drain_percent {
        let hours = duration_secs as f64 / 3600.0;
        if hours >= 0.05 {
            Some(round2(pct / hours))
        } else {
            None
        }
    } else {
        None
    };

    // DRIPS (Deepest Runtime Idle Platform State) percentage
    let drips_percent = if let Some(p) = attrs
        .get("DripsPercent")
        .and_then(|v| v.trim().parse::<f64>().ok())
    {
        Some(round1(p.clamp(0.0, 100.0)))
    } else {
        let low_power_raw = attrs
            .get("HwLowPowerStateTime")
            .or_else(|| attrs.get("SwLowPowerStateTime"))
            .or_else(|| attrs.get("LowPowerStateTime"))
            .and_then(|v| v.trim().parse::<u64>().ok());
        match low_power_raw {
            Some(lp) if raw_duration_num > 0 => {
                let pct = if lp <= raw_duration_num {
                    (lp as f64 / raw_duration_num as f64) * 100.0
                } else if duration_secs > 0 {
                    ((lp / 10_000_000) as f64 / duration_secs as f64) * 100.0
                } else {
                    0.0
                };
                Some(round1(pct.clamp(0.0, 100.0)))
            }
            _ => None,
        }
    };

    let is_abnormal = drain_rate_per_hour.map(|r| r > 3.0).unwrap_or(false)
        || (duration_secs >= 300 && drips_percent.map(|d| d < 75.0).unwrap_or(false))
        || energy_drain_mwh.map(|d| d > 2500).unwrap_or(false);

    let sess = SleepSession {
        id,
        start_time,
        end_time,
        duration_secs,
        mode: "s0ix".to_string(),
        sleep_reason,
        wake_source: translated_exit.raw_name,
        wake_source_friendly: translated_exit.friendly_name,
        wake_advice: translated_exit.advice,
        energy_drain_mwh,
        drain_percent,
        drain_rate_per_hour,
        drips_percent,
        bios_init_ms: None,
        driver_init_ms: None,
        wake_duration_ms: None,
        is_abnormal,
        offenders: Vec::new(),
    };

    (sess, raw_duration_num)
}

fn parse_s0ix_offender(
    attrs: &HashMap<String, String>,
    session_duration_raw: u64,
    session_duration_secs: u64,
) -> Option<SleepOffender> {
    let raw_name = attrs
        .get("Name")
        .or_else(|| attrs.get("FriendlyName"))
        .or_else(|| attrs.get("Id"))
        .cloned()?;
    if raw_name.trim().is_empty() {
        return None;
    }

    let translated = translate_offender_name(&raw_name);
    let active_percent = if let Some(p) = attrs
        .get("ActivePercent")
        .or_else(|| attrs.get("PercentActive"))
        .and_then(|v| v.trim().parse::<f64>().ok())
    {
        Some(round1(p.clamp(0.0, 100.0)))
    } else if let Some(active_raw) = attrs
        .get("ActiveTime")
        .and_then(|v| v.trim().parse::<u64>().ok())
    {
        if session_duration_raw > 0 && active_raw <= session_duration_raw {
            Some(round1(
                ((active_raw as f64 / session_duration_raw as f64) * 100.0).clamp(0.0, 100.0),
            ))
        } else if session_duration_secs > 0 {
            let active_secs = if active_raw >= 10_000_000 {
                active_raw / 10_000_000
            } else {
                active_raw
            };
            Some(round1(
                ((active_secs as f64 / session_duration_secs as f64) * 100.0).clamp(0.0, 100.0),
            ))
        } else {
            None
        }
    } else {
        None
    };

    Some(SleepOffender {
        name: translated.raw_name,
        friendly_name: translated.friendly_name,
        category: translated.category,
        active_percent,
        hit_count: 1,
        advice: translated.advice,
    })
}

async fn collect_s3_event_log_diagnostics(
    capabilities: SleepCapabilities,
    is_elevated: bool,
    requires_elevation_for_s0ix: bool,
    source_kind: &str,
    summary_notice: Option<String>,
) -> Result<SleepDiagnosticsData, String> {
    let query = "*[System[(Provider[@Name='Microsoft-Windows-Power-Troubleshooter'] and EventID=1) or (Provider[@Name='Microsoft-Windows-Kernel-Power'] and (EventID=42 or EventID=107))]]";
    let q_arg = format!("/q:{}", query);
    let wevt_args = ["qe", "System", q_arg.as_str(), "/f:xml", "/rd:true", "/c:80"];

    let (evt_res, wake_armed_devices, wake_timers, bat_report) = tokio::join!(
        crate::cmd_util::run_hidden("wevtutil", &wevt_args),
        collect_wake_armed_devices(),
        collect_wake_timers(is_elevated),
        crate::battery_report::collect_battery_report()
    );

    let output = evt_res?;

    if output.exit_code != 0 && output.stdout.trim().is_empty() {
        return Err(format!(
            "读取 Windows 系统电源事件日志失败 (退出码 {}): {}",
            output.exit_code,
            output.stderr.trim()
        ));
    }

    let mut sessions = parse_s3_events_xml(&output.stdout)?;

    if let Ok(report) = bat_report {
        correlate_s3_battery_drain(&mut sessions, &report.recent_usage);
    }

    let top_offenders = aggregate_top_offenders(&sessions);

    Ok(SleepDiagnosticsData {
        capabilities,
        requires_elevation_for_s0ix,
        source_kind: source_kind.to_string(),
        sessions,
        top_offenders,
        wake_armed_devices,
        wake_timers,
        summary_notice,
    })
}

/// Main entry point: automatically adapts to S0ix (Modern Standby) or S3 (Traditional Sleep).
pub async fn collect_sleep_diagnostics(is_elevated: bool) -> Result<SleepDiagnosticsData, String> {
    let caps = detect_sleep_capabilities().await;

    if caps.supports_s0ix {
        if is_elevated {
            let temp_path = crate::cmd_util::temp_report_path("sleepstudy-report.xml");
            let path_str = temp_path.to_string_lossy().to_string();

            let sleepstudy_args = ["/sleepstudy", "/xml", "/output", path_str.as_str()];
            let (cmd_res, wake_armed_devices, wake_timers) = tokio::join!(
                crate::cmd_util::run_hidden("powercfg", &sleepstudy_args),
                collect_wake_armed_devices(),
                collect_wake_timers(true)
            );

            if let Ok(out) = cmd_res {
                if out.exit_code == 0 || temp_path.exists() {
                    let read_res = std::fs::read(&temp_path);
                    let _ = std::fs::remove_file(&temp_path);
                    if let Ok(bytes) = read_res {
                        let xml = decode_xml_bytes(&bytes);
                        if let Ok(mut data) = parse_sleepstudy_xml_content(&xml) {
                            data.capabilities = caps;
                            data.requires_elevation_for_s0ix = false;
                            data.source_kind = "s0ix_sleepstudy".to_string();
                            data.wake_armed_devices = wake_armed_devices;
                            data.wake_timers = wake_timers;
                            return Ok(data);
                        }
                    }
                } else {
                    let _ = std::fs::remove_file(&temp_path);
                }
            }

            // Fallback to event log if sleepstudy XML generation failed unexpectedly.
            return collect_s3_event_log_diagnostics(
                caps,
                true,
                false,
                "s0ix_fallback_event_log",
                Some("未能生成 Modern Standby SleepStudy XML，已自动回退展示系统电源事件日志。".to_string()),
            )
            .await;
        } else {
            return collect_s3_event_log_diagnostics(
                caps,
                false,
                true,
                "s0ix_fallback_event_log",
                Some("当前设备支持 Modern Standby (S0ix)，以管理员身份重启 Slumber 即可解锁完整 DRIPS 深度待机与耗电元凶报告；当前展示基础系统事件日志。".to_string()),
            )
            .await;
        }
    }

    collect_s3_event_log_diagnostics(
        caps,
        is_elevated,
        false,
        "s3_event_log",
        Some("当前设备采用传统待机 (S3) 模式，已自动结合 Windows 电源事件日志与电池报告分析睡眠耗电与唤醒元凶。".to_string()),
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE_POWERCFG_A_ZH_S3: &str = r#"此系统上有以下睡眠状态:
    待机 (S3)

此系统上没有以下睡眠状态:
    待机 (S1)
        系统固件不支持此待机状态。

    休眠
        尚未启用休眠。

    待机(S0 低电量待机)
        系统固件不支持此待机状态。
"#;

    const SAMPLE_POWERCFG_A_EN_S0IX: &str = r#"The following sleep states are available on this system:
    Standby (S0 Low Power Idle) Network Connected
    Hibernate
    Fast Startup

The following sleep states are not available on this system:
    Standby (S1)
        The system firmware does not support this standby state.
    Standby (S3)
        The system firmware does not support this standby state.
"#;

    const SAMPLE_S3_EVENTS_XML: &str = r#"<Event xmlns='http://schemas.microsoft.com/win/2004/08/events/event'><System><Provider Name='Microsoft-Windows-Power-Troubleshooter'/><EventID>1</EventID><TimeCreated SystemTime='2026-12-18T10:55:07.2689288Z'/><EventRecordID>128818</EventRecordID></System><EventData><Data Name='SleepTime'>2026-12-18T09:46:10.0000000Z</Data><Data Name='WakeTime'>2026-12-18T10:55:22.0000000Z</Data><Data Name='SleepDuration'>1789</Data><Data Name='WakeDuration'>1802</Data><Data Name='DriverInitDuration'>1664</Data><Data Name='BiosInitDuration'>698</Data><Data Name='TargetState'>4</Data><Data Name='WakeSourceType'>5</Data><Data Name='WakeSourceText'>USB Composite Device</Data><Data Name='WakeTimerOwner'></Data></EventData></Event><Event xmlns='http://schemas.microsoft.com/win/2004/08/events/event'><System><Provider Name='Microsoft-Windows-Kernel-Power'/><EventID>42</EventID><TimeCreated SystemTime='2026-12-18T09:46:12.0000000Z'/><EventRecordID>128789</EventRecordID></System><EventData><Data Name='TargetState'>4</Data><Data Name='Reason'>4</Data></EventData></Event>"#;

    const SAMPLE_SLEEPSTUDY_XML: &str = r#"<?xml version="1.0" encoding="utf-8"?>
<SleepStudyReport>
  <ScenarioInstances>
    <ScenarioInstance
      Id="101"
      EntryTimestamp="2026-12-20T01:00:00Z"
      Duration="36000000000"
      EntryReason="5"
      ExitReason="1"
      EnergyChange="-3200"
      FullChargeCapacity="64000"
      HwLowPowerStateTime="21600000000"
    >
      <TopOffenders>
        <Offender Name="Realtek PCIe GbE Family Controller" ActiveTime="10800000000" />
        <Offender Name="PDC Network Connectivity" ActiveTime="5400000000" />
      </TopOffenders>
    </ScenarioInstance>
  </ScenarioInstances>
</SleepStudyReport>"#;

    #[test]
    fn test_parse_powercfg_a_zh_s3() {
        let caps = parse_powercfg_a(SAMPLE_POWERCFG_A_ZH_S3);
        assert!(!caps.supports_s0ix);
        assert!(caps.supports_s3);
        assert!(!caps.supports_hibernate);
        assert_eq!(caps.active_mode, "s3");
    }

    #[test]
    fn test_parse_powercfg_a_en_s0ix() {
        let caps = parse_powercfg_a(SAMPLE_POWERCFG_A_EN_S0IX);
        assert!(caps.supports_s0ix);
        assert!(!caps.supports_s3);
        assert!(caps.supports_hibernate);
        assert_eq!(caps.active_mode, "s0ix");
    }

    #[test]
    fn test_parse_s3_events_and_correlate_drain() {
        let mut sessions = parse_s3_events_xml(SAMPLE_S3_EVENTS_XML).expect("should parse S3 xml");
        assert_eq!(sessions.len(), 1);
        let s = &sessions[0];
        assert_eq!(s.id, "s3-128818");
        assert_eq!(s.mode, "s3");
        assert_eq!(s.duration_secs, 4152);
        assert_eq!(s.sleep_reason, "合上屏幕盖");
        assert_eq!(s.wake_source, "USB Composite Device");
        assert!(s.wake_source_friendly.contains("USB 复合外设"));
        assert_eq!(s.bios_init_ms, Some(698));
        assert_eq!(s.driver_init_ms, Some(1664));
        assert_eq!(s.wake_duration_ms, Some(1802));
        assert_eq!(s.offenders.len(), 1);

        let usage = vec![BatteryUsagePoint {
            timestamp: "2026-12-18T09:46:10Z".to_string(),
            entry_type: "Suspend".to_string(),
            ac: false,
            charge_mwh: 58040,
            full_charge_mwh: 69920,
            percent: 83.0,
            duration_secs: 4152,
            discharge_mwh: 2100,
        }];
        correlate_s3_battery_drain(&mut sessions, &usage);
        assert_eq!(sessions[0].energy_drain_mwh, Some(2100));
        assert_eq!(sessions[0].drain_percent, Some(3.0));
        assert_eq!(sessions[0].drain_rate_per_hour, Some(2.6));
        assert!(sessions[0].is_abnormal);
    }

    #[test]
    fn test_parse_sleepstudy_xml() {
        let data =
            parse_sleepstudy_xml_content(SAMPLE_SLEEPSTUDY_XML).expect("should parse S0ix XML");
        assert_eq!(data.capabilities.active_mode, "s0ix");
        assert_eq!(data.sessions.len(), 1);

        let sess = &data.sessions[0];
        assert_eq!(sess.id, "s0ix-101");
        assert_eq!(sess.duration_secs, 3600);
        assert_eq!(sess.sleep_reason, "合上屏幕盖");
        assert_eq!(sess.energy_drain_mwh, Some(3200));
        assert_eq!(sess.drain_percent, Some(5.0));
        assert_eq!(sess.drain_rate_per_hour, Some(5.0));
        assert_eq!(sess.drips_percent, Some(60.0));
        assert!(sess.is_abnormal);

        assert_eq!(sess.offenders.len(), 2);
        assert_eq!(sess.offenders[0].active_percent, Some(30.0));
        assert_eq!(sess.offenders[0].category, "network");
        assert_eq!(sess.offenders[1].active_percent, Some(15.0));

        assert_eq!(data.top_offenders.len(), 2);
    }

    #[test]
    fn test_charging_while_asleep_not_flagged_as_abnormal_drain() {
        let charging_xml = r#"<?xml version="1.0" encoding="utf-8"?>
<SleepStudyReport>
  <ScenarioInstances>
    <ScenarioInstance
      Id="202"
      EntryTimestamp="2026-12-21T01:00:00Z"
      Duration="36000000000"
      EntryReason="5"
      ExitReason="1"
      EnergyChange="12000"
      FullChargeCapacity="64000"
      HwLowPowerStateTime="34200000000"
    />
  </ScenarioInstances>
</SleepStudyReport>"#;

        let data = parse_sleepstudy_xml_content(charging_xml).expect("should parse charging XML");
        let sess = &data.sessions[0];
        assert_eq!(sess.energy_drain_mwh, Some(-12000));
        assert_eq!(sess.drain_percent, Some(0.0));
        assert_eq!(sess.drain_rate_per_hour, Some(0.0));
        assert!(!sess.is_abnormal);
    }
}
