use std::sync::OnceLock;
use std::time::{Duration, Instant};

use chrono::Utc;
use quick_xml::events::Event;
use quick_xml::Reader;
use serde::Serialize;
use tokio::sync::Mutex;

#[derive(Debug, Clone, Serialize)]
pub struct BatteryHardwareInfo {
    pub id: String,
    pub manufacturer: String,
    pub serial_number: String,
    pub chemistry: String,
    pub design_capacity_mwh: u32,
    pub full_charge_mwh: u32,
    pub health_percent: f64,
    pub cycle_count: u32,
}

#[derive(Debug, Clone, Serialize)]
pub struct BatteryHistoryPoint {
    pub date: String,
    pub design_capacity_mwh: u32,
    pub full_charge_mwh: u32,
    pub health_percent: f64,
    pub cycle_count: u32,
}

#[derive(Debug, Clone, Serialize)]
pub struct BatteryUsagePoint {
    pub timestamp: String,
    pub entry_type: String,
    pub ac: bool,
    pub charge_mwh: u32,
    pub full_charge_mwh: u32,
    pub percent: f64,
    pub duration_secs: u64,
    pub discharge_mwh: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct BatteryReportData {
    pub computer_name: String,
    pub manufacturer: String,
    pub product_name: String,
    pub bios_version: String,
    pub connected_standby: bool,
    pub batteries: Vec<BatteryHardwareInfo>,
    pub design_runtime_secs: Option<u64>,
    pub full_charge_runtime_secs: Option<u64>,
    pub history: Vec<BatteryHistoryPoint>,
    pub recent_usage: Vec<BatteryUsagePoint>,
    pub generated_at: String,
}

/// Parse ISO 8601 duration strings produced by Windows powercfg,
/// e.g. `PT1H28M57S`, `P1DT15H50M39S`, `PT0S`, `PT45M`, `P2D`.
pub fn parse_iso8601_duration_secs(input: &str) -> Option<u64> {
    let s = input.trim();
    if !s.starts_with('P') || s.len() < 2 {
        return None;
    }
    let mut rest = &s[1..];
    let mut in_time = false;
    let mut total_secs: f64 = 0.0;
    let mut matched_any = false;

    while !rest.is_empty() {
        if let Some(after_t) = rest.strip_prefix('T') {
            in_time = true;
            rest = after_t;
            continue;
        }
        let num_end = rest
            .find(|c: char| !c.is_ascii_digit() && c != '.')
            .unwrap_or(rest.len());
        if num_end == 0 || num_end >= rest.len() {
            return None;
        }
        let val: f64 = rest[..num_end].parse().ok()?;
        let unit = rest.as_bytes()[num_end] as char;
        rest = &rest[num_end + 1..];
        matched_any = true;

        match (in_time, unit) {
            (false, 'D') => total_secs += val * 86_400.0,
            (false, 'W') => total_secs += val * 7.0 * 86_400.0,
            (false, 'M') => total_secs += val * 30.0 * 86_400.0,
            (false, 'Y') => total_secs += val * 365.0 * 86_400.0,
            (true, 'H') => total_secs += val * 3_600.0,
            (true, 'M') => total_secs += val * 60.0,
            (true, 'S') => total_secs += val,
            _ => return None,
        }
    }

    if matched_any {
        Some(total_secs.round() as u64)
    } else {
        None
    }
}

fn round1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

fn compute_health_percent(design: u32, full: u32) -> f64 {
    if design == 0 {
        return 0.0;
    }
    round1((full as f64 / design as f64) * 100.0)
}

fn local_name_str(name: &[u8]) -> &str {
    let s = std::str::from_utf8(name).unwrap_or("");
    match s.rsplit_once(':') {
        Some((_, local)) => local,
        None => s,
    }
}

fn read_attrs(
    e: &quick_xml::events::BytesStart<'_>,
) -> std::collections::HashMap<String, String> {
    let mut map = std::collections::HashMap::new();
    for attr in e.attributes().flatten() {
        let key = local_name_str(attr.key.as_ref()).to_string();
        if let Ok(val) = attr.unescape_value() {
            map.insert(key, val.into_owned());
        }
    }
    map
}

fn parse_u32(val: &str) -> u32 {
    val.trim().parse::<u32>().unwrap_or(0)
}

fn parse_i64(val: &str) -> i64 {
    val.trim().parse::<i64>().unwrap_or(0)
}

fn parse_u64(val: &str) -> u64 {
    val.trim().parse::<u64>().unwrap_or(0)
}

fn extract_date_prefix(ts: &str) -> String {
    let trimmed = ts.trim();
    if trimmed.len() >= 10 {
        trimmed[..10].to_string()
    } else {
        trimmed.to_string()
    }
}

#[derive(Default)]
struct BatteryBuilder {
    id: String,
    manufacturer: String,
    serial_number: String,
    chemistry: String,
    design_capacity_mwh: u32,
    full_charge_mwh: u32,
    cycle_count: u32,
}

impl BatteryBuilder {
    fn build(self) -> BatteryHardwareInfo {
        let health_percent =
            compute_health_percent(self.design_capacity_mwh, self.full_charge_mwh);
        BatteryHardwareInfo {
            id: self.id,
            manufacturer: self.manufacturer,
            serial_number: self.serial_number,
            chemistry: self.chemistry,
            design_capacity_mwh: self.design_capacity_mwh,
            full_charge_mwh: self.full_charge_mwh,
            health_percent,
            cycle_count: self.cycle_count,
        }
    }
}

/// Pure function to parse `powercfg /batteryreport /xml` content.
pub fn parse_battery_report_xml(xml: &str) -> Result<BatteryReportData, String> {
    let cleaned = xml.trim_start_matches('\u{feff}');
    if cleaned.trim().is_empty() {
        return Err("电池报告 XML 内容为空".to_string());
    }

    let mut reader = Reader::from_str(cleaned);
    reader.config_mut().trim_text(true);

    let mut path: Vec<String> = Vec::new();
    let mut found_root = false;

    let mut computer_name = String::new();
    let mut manufacturer = String::new();
    let mut product_name = String::new();
    let mut bios_version = String::new();
    let mut connected_standby = false;
    let mut generated_at = String::new();

    let mut batteries: Vec<BatteryHardwareInfo> = Vec::new();
    let mut current_battery: Option<BatteryBuilder> = None;

    let mut design_runtime_secs: Option<u64> = None;
    let mut full_charge_runtime_secs: Option<u64> = None;

    let mut history: Vec<BatteryHistoryPoint> = Vec::new();
    let mut recent_usage: Vec<BatteryUsagePoint> = Vec::new();

    let mut buf = Vec::new();
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) => {
                let tag = local_name_str(e.name().as_ref()).to_string();
                if tag == "BatteryReport" {
                    found_root = true;
                }
                if tag == "Battery" && path.last().map(|s| s.as_str()) == Some("Batteries") {
                    current_battery = Some(BatteryBuilder::default());
                } else if tag == "UsageEntry"
                    && path.last().map(|s| s.as_str()) == Some("RecentUsage")
                {
                    if let Some(pt) = parse_usage_entry(&read_attrs(e)) {
                        recent_usage.push(pt);
                    }
                } else if tag == "HistoryEntry"
                    && path.last().map(|s| s.as_str()) == Some("History")
                {
                    if let Some(pt) = parse_history_entry(&read_attrs(e)) {
                        history.push(pt);
                    }
                }
                path.push(tag);
            }
            Ok(Event::Empty(ref e)) => {
                let qname = e.name();
                let tag = local_name_str(qname.as_ref());
                if tag == "UsageEntry" && path.last().map(|s| s.as_str()) == Some("RecentUsage") {
                    if let Some(pt) = parse_usage_entry(&read_attrs(e)) {
                        recent_usage.push(pt);
                    }
                } else if tag == "HistoryEntry"
                    && path.last().map(|s| s.as_str()) == Some("History")
                {
                    if let Some(pt) = parse_history_entry(&read_attrs(e)) {
                        history.push(pt);
                    }
                }
            }
            Ok(Event::Text(e)) => {
                let text = e.unescape().map(|c| c.into_owned()).unwrap_or_default();
                let trimmed = text.trim();
                if trimmed.is_empty() {
                    buf.clear();
                    continue;
                }
                let len = path.len();
                let cur = path.last().map(|s| s.as_str()).unwrap_or("");
                let parent = if len >= 2 { path[len - 2].as_str() } else { "" };
                let grand = if len >= 3 { path[len - 3].as_str() } else { "" };

                match (grand, parent, cur) {
                    (_, "ReportInformation", "ScanTime") => {
                        generated_at = trimmed.to_string();
                    }
                    (_, "ReportInformation", "LocalScanTime") => {
                        if generated_at.is_empty() {
                            generated_at = trimmed.to_string();
                        }
                    }
                    (_, "SystemInformation", "ComputerName") => {
                        computer_name = trimmed.to_string();
                    }
                    (_, "SystemInformation", "SystemManufacturer") => {
                        manufacturer = trimmed.to_string();
                    }
                    (_, "SystemInformation", "SystemProductName") => {
                        product_name = trimmed.to_string();
                    }
                    (_, "SystemInformation", "BIOSVersion") => {
                        bios_version = trimmed.to_string();
                    }
                    (_, "SystemInformation", "ConnectedStandby") => {
                        connected_standby =
                            trimmed == "1" || trimmed.eq_ignore_ascii_case("true");
                    }
                    ("Batteries", "Battery", field) => {
                        if let Some(ref mut bat) = current_battery {
                            match field {
                                "Id" => bat.id = trimmed.to_string(),
                                "Manufacturer" => bat.manufacturer = trimmed.to_string(),
                                "SerialNumber" => bat.serial_number = trimmed.to_string(),
                                "Chemistry" => bat.chemistry = trimmed.to_string(),
                                "DesignCapacity" => bat.design_capacity_mwh = parse_u32(trimmed),
                                "FullChargeCapacity" => bat.full_charge_mwh = parse_u32(trimmed),
                                "CycleCount" => bat.cycle_count = parse_u32(trimmed),
                                _ => {}
                            }
                        }
                    }
                    ("RuntimeEstimates", "DesignCapacity", "ActiveRuntime") => {
                        design_runtime_secs =
                            parse_iso8601_duration_secs(trimmed).filter(|&s| s > 0);
                    }
                    ("RuntimeEstimates", "FullChargeCapacity", "ActiveRuntime") => {
                        full_charge_runtime_secs =
                            parse_iso8601_duration_secs(trimmed).filter(|&s| s > 0);
                    }
                    _ => {}
                }
            }
            Ok(Event::End(ref e)) => {
                let qname = e.name();
                let tag = local_name_str(qname.as_ref());
                if tag == "Battery" {
                    if let Some(bat) = current_battery.take() {
                        batteries.push(bat.build());
                    }
                }
                path.pop();
            }
            Ok(Event::Eof) => break,
            Err(err) => {
                return Err(format!("解析电池报告 XML 失败: {}", err));
            }
            _ => {}
        }
        buf.clear();
    }

    if !found_root {
        return Err("无效的电池报告 XML：缺少 <BatteryReport> 根节点".to_string());
    }

    if generated_at.is_empty() {
        generated_at = Utc::now().to_rfc3339();
    }

    Ok(BatteryReportData {
        computer_name,
        manufacturer,
        product_name,
        bios_version,
        connected_standby,
        batteries,
        design_runtime_secs,
        full_charge_runtime_secs,
        history,
        recent_usage,
        generated_at,
    })
}

fn parse_usage_entry(
    attrs: &std::collections::HashMap<String, String>,
) -> Option<BatteryUsagePoint> {
    let timestamp = attrs
        .get("Timestamp")
        .filter(|s| !s.trim().is_empty())
        .or_else(|| attrs.get("LocalTimestamp"))
        .cloned()?;
    let entry_type = attrs
        .get("EntryType")
        .cloned()
        .unwrap_or_else(|| "Unknown".to_string());
    let ac = attrs
        .get("Ac")
        .map(|v| v.trim() == "1" || v.trim().eq_ignore_ascii_case("true"))
        .unwrap_or(false);
    let charge_mwh = attrs
        .get("ChargeCapacity")
        .map(|v| parse_u32(v))
        .unwrap_or(0);
    let full_charge_mwh = attrs
        .get("FullChargeCapacity")
        .map(|v| parse_u32(v))
        .unwrap_or(0);
    let percent = if full_charge_mwh > 0 {
        round1(((charge_mwh as f64 / full_charge_mwh as f64) * 100.0).clamp(0.0, 100.0))
    } else {
        0.0
    };
    // Windows UsageEntry Duration is in 100-nanosecond ticks.
    let duration_ticks = attrs.get("Duration").map(|v| parse_u64(v)).unwrap_or(0);
    let duration_secs = duration_ticks / 10_000_000;
    let discharge_mwh = attrs.get("Discharge").map(|v| parse_i64(v)).unwrap_or(0);

    Some(BatteryUsagePoint {
        timestamp,
        entry_type,
        ac,
        charge_mwh,
        full_charge_mwh,
        percent,
        duration_secs,
        discharge_mwh,
    })
}

fn parse_history_entry(
    attrs: &std::collections::HashMap<String, String>,
) -> Option<BatteryHistoryPoint> {
    let design_capacity_mwh = attrs
        .get("DesignCapacity")
        .map(|v| parse_u32(v))
        .unwrap_or(0);
    let full_charge_mwh = attrs
        .get("FullChargeCapacity")
        .map(|v| parse_u32(v))
        .unwrap_or(0);
    if design_capacity_mwh == 0 && full_charge_mwh == 0 {
        return None;
    }
    let raw_date = attrs
        .get("LocalStartDate")
        .filter(|s| !s.trim().is_empty())
        .or_else(|| attrs.get("StartDate"))?;
    let date = extract_date_prefix(raw_date);
    let cycle_count = attrs.get("CycleCount").map(|v| parse_u32(v)).unwrap_or(0);
    let health_percent = compute_health_percent(design_capacity_mwh, full_charge_mwh);

    Some(BatteryHistoryPoint {
        date,
        design_capacity_mwh,
        full_charge_mwh,
        health_percent,
        cycle_count,
    })
}

static BATTERY_REPORT_CACHE: OnceLock<Mutex<Option<(BatteryReportData, Instant)>>> =
    OnceLock::new();

/// Run `powercfg /batteryreport /xml /output <temp_path>`, parse the XML, and clean up the temporary file.
/// 使用 10 秒短期缓存 + 单飞互斥锁，避免并发调用时重复执行 `powercfg /batteryreport` 或抢占临时文件。
pub async fn collect_battery_report() -> Result<BatteryReportData, String> {
    let cache = BATTERY_REPORT_CACHE.get_or_init(|| Mutex::new(None));
    let mut guard = cache.lock().await;

    if let Some((ref cached, at)) = *guard {
        if at.elapsed() < Duration::from_secs(10) {
            return Ok(cached.clone());
        }
    }

    let temp_path = crate::cmd_util::temp_report_path("battery-report.xml");
    let path_str = temp_path.to_string_lossy().to_string();

    let output = crate::cmd_util::run_hidden(
        "powercfg",
        &["/batteryreport", "/xml", "/output", &path_str],
    )
    .await?;

    if output.exit_code != 0 && !temp_path.exists() {
        let detail = if !output.stderr.trim().is_empty() {
            output.stderr.trim()
        } else {
            output.stdout.trim()
        };
        return Err(format!(
            "生成电池报告失败 (退出码 {}): {}",
            output.exit_code, detail
        ));
    }

    let raw_bytes = std::fs::read(&temp_path)
        .map_err(|e| format!("读取临时电池报告文件失败: {}", e));
    let _ = std::fs::remove_file(&temp_path);

    let bytes = raw_bytes?;
    let xml = decode_xml_bytes(&bytes);
    let parsed = parse_battery_report_xml(&xml)?;
    *guard = Some((parsed.clone(), Instant::now()));
    Ok(parsed)
}

pub(crate) fn decode_xml_bytes(bytes: &[u8]) -> String {
    if bytes.len() >= 2 && bytes[0] == 0xFF && bytes[1] == 0xFE {
        let u16s: Vec<u16> = bytes[2..]
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        return String::from_utf16_lossy(&u16s);
    }
    if bytes.len() >= 2 && bytes[0] == 0xFE && bytes[1] == 0xFF {
        let u16s: Vec<u16> = bytes[2..]
            .chunks_exact(2)
            .map(|c| u16::from_be_bytes([c[0], c[1]]))
            .collect();
        return String::from_utf16_lossy(&u16s);
    }
    String::from_utf8_lossy(bytes).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE_BATTERY_REPORT_XML: &str = r#"<?xml version="1.0" encoding="utf-8"?>
<?xml-stylesheet type='text/xsl' href='C:\battery-stylesheet.xsl'?>
<BatteryReport xmlns="http://schemas.microsoft.com/battery/2012">
  <ReportInformation>
    <ScanTime>2026-12-23T04:07:47Z</ScanTime>
    <LocalScanTime>2026-12-23T12:07:47</LocalScanTime>
  </ReportInformation>
  <SystemInformation>
    <ComputerName>深蓝咏叹</ComputerName>
    <SystemManufacturer>LENOVO</SystemManufacturer>
    <SystemProductName>82RF</SystemProductName>
    <BIOSVersion>J2CN40WW</BIOSVersion>
    <ConnectedStandby>0</ConnectedStandby>
  </SystemInformation>
  <Batteries>
    <Battery>
      <Id>L21B4PC0</Id>
      <Manufacturer>BYD</Manufacturer>
      <SerialNumber>  879</SerialNumber>
      <Chemistry>LiP</Chemistry>
      <DesignCapacity>80000</DesignCapacity>
      <FullChargeCapacity>69910</FullChargeCapacity>
      <CycleCount>270</CycleCount>
    </Battery>
  </Batteries>
  <RuntimeEstimates>
    <DesignCapacity>
      <Capacity>80000</Capacity>
      <ActiveRuntime>PT1H41M47S</ActiveRuntime>
      <ConnectedStandbyRuntime>PT0S</ConnectedStandbyRuntime>
    </DesignCapacity>
    <FullChargeCapacity>
      <Capacity>69910</Capacity>
      <ActiveRuntime>PT1H28M57S</ActiveRuntime>
      <ConnectedStandbyRuntime>PT0S</ConnectedStandbyRuntime>
    </FullChargeCapacity>
  </RuntimeEstimates>
  <RecentUsage>
    <UsageEntry
      Timestamp="2026-12-18T07:29:15Z"
      LocalTimestamp="2026-12-18T15:29:15"
      Duration="71910870505"
      Ac="0"
      EntryType="Suspend"
      ChargeCapacity="41230"
      Discharge="-28000"
      FullChargeCapacity="69870"
      />
    <UsageEntry
      Timestamp="2026-12-18T09:46:10Z"
      LocalTimestamp="2026-12-18T17:46:10"
      Duration="41526115399"
      Ac="0"
      EntryType="Suspend"
      ChargeCapacity="58040"
      Discharge="2100"
      FullChargeCapacity="69920"
      />
  </RecentUsage>
  <History>
    <HistoryEntry
      StartDate="2022-08-01T00:00:48Z"
      LocalStartDate="2022-08-01T08:00:48"
      DesignCapacity="80000"
      FullChargeCapacity="81711"
      CycleCount="4"
      ActiveAcTime="P1DT15H50M39S"
      />
    <HistoryEntry
      StartDate="2026-12-21T16:00:00Z"
      LocalStartDate="2026-12-22T00:00:00"
      DesignCapacity="80000"
      FullChargeCapacity="69910"
      CycleCount="270"
      />
  </History>
</BatteryReport>"#;

    #[test]
    fn test_iso8601_duration_parsing() {
        assert_eq!(parse_iso8601_duration_secs("PT0S"), Some(0));
        assert_eq!(parse_iso8601_duration_secs("PT1H28M57S"), Some(5337));
        assert_eq!(parse_iso8601_duration_secs("PT1H41M47S"), Some(6107));
        assert_eq!(
            parse_iso8601_duration_secs("P1DT15H50M39S"),
            Some(86400 + 15 * 3600 + 50 * 60 + 39)
        );
        assert_eq!(parse_iso8601_duration_secs("P2D"), Some(172800));
        assert_eq!(parse_iso8601_duration_secs("invalid"), None);
    }

    #[test]
    fn test_parse_battery_report_xml() {
        let report = parse_battery_report_xml(SAMPLE_BATTERY_REPORT_XML).expect("should parse");
        assert_eq!(report.computer_name, "深蓝咏叹");
        assert_eq!(report.manufacturer, "LENOVO");
        assert_eq!(report.product_name, "82RF");
        assert_eq!(report.bios_version, "J2CN40WW");
        assert!(!report.connected_standby);
        assert_eq!(report.generated_at, "2026-12-23T04:07:47Z");

        assert_eq!(report.batteries.len(), 1);
        let bat = &report.batteries[0];
        assert_eq!(bat.id, "L21B4PC0");
        assert_eq!(bat.manufacturer, "BYD");
        assert_eq!(bat.serial_number, "879");
        assert_eq!(bat.chemistry, "LiP");
        assert_eq!(bat.design_capacity_mwh, 80000);
        assert_eq!(bat.full_charge_mwh, 69910);
        assert_eq!(bat.health_percent, 87.4);
        assert_eq!(bat.cycle_count, 270);

        assert_eq!(report.design_runtime_secs, Some(6107));
        assert_eq!(report.full_charge_runtime_secs, Some(5337));

        assert_eq!(report.recent_usage.len(), 2);
        let u0 = &report.recent_usage[0];
        assert_eq!(u0.timestamp, "2026-12-18T07:29:15Z");
        assert_eq!(u0.entry_type, "Suspend");
        assert!(!u0.ac);
        assert_eq!(u0.duration_secs, 7191);
        assert_eq!(u0.discharge_mwh, -28000);
        assert_eq!(u0.percent, 59.0);

        let u1 = &report.recent_usage[1];
        assert_eq!(u1.discharge_mwh, 2100);
        assert_eq!(u1.duration_secs, 4152);

        assert_eq!(report.history.len(), 2);
        assert_eq!(report.history[0].date, "2022-08-01");
        assert_eq!(report.history[0].health_percent, 102.1);
        assert_eq!(report.history[1].date, "2026-12-22");
        assert_eq!(report.history[1].health_percent, 87.4);
    }

    #[test]
    fn test_parse_battery_report_xml_rejects_invalid() {
        assert!(parse_battery_report_xml("").is_err());
        assert!(parse_battery_report_xml("<OtherRoot/>").is_err());
    }
}
