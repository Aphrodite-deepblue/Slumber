export type ThemeMode = "dark" | "light";

export type NavTab =
  | "overview"
  | "sleep"
  | "requests"
  | "automation"
  | "battery";

export interface SystemContext {
  app_name: string;
  version: string;
  is_elevated: boolean;
  sleep_mode: string;
  supports_s0ix: boolean;
  supports_s3: boolean;
  supports_hibernate: boolean;
  device_model: string;
  active_power_scheme: string;
}

export interface LiveBatterySnapshot {
  has_battery: boolean;
  percent: number;
  power_online: boolean;
  state: "charging" | "discharging" | "ac_idle" | "no_battery" | string;
  power_watts: number;
  voltage_volts: number;
  remaining_mwh: number;
  full_charge_mwh: number;
  design_capacity_mwh: number;
  health_percent: number;
  cycle_count: number;
  estimated_minutes: number | null;
  active_power_scheme: string;
  timestamp_ms: number;
}

export interface BatteryHardwareInfo {
  id: string;
  manufacturer: string;
  serial_number: string;
  chemistry: string;
  design_capacity_mwh: number;
  full_charge_mwh: number;
  health_percent: number;
  cycle_count: number;
}

export interface BatteryHistoryPoint {
  date: string;
  design_capacity_mwh: number;
  full_charge_mwh: number;
  health_percent: number;
  cycle_count: number;
}

export interface BatteryUsagePoint {
  timestamp: string;
  entry_type: string;
  ac: boolean;
  charge_mwh: number;
  full_charge_mwh: number;
  percent: number;
  duration_secs: number;
  discharge_mwh: number;
}

export interface BatteryReportData {
  computer_name: string;
  manufacturer: string;
  product_name: string;
  bios_version: string;
  connected_standby: boolean;
  batteries: BatteryHardwareInfo[];
  design_runtime_secs: number | null;
  full_charge_runtime_secs: number | null;
  history: BatteryHistoryPoint[];
  recent_usage: BatteryUsagePoint[];
  generated_at: string;
}

export interface SleepCapabilities {
  supports_s0ix: boolean;
  supports_s3: boolean;
  supports_hibernate: boolean;
  active_mode: "s0ix" | "s3" | "unknown" | string;
}

export interface SleepOffender {
  name: string;
  friendly_name: string;
  category: string;
  active_percent: number | null;
  hit_count: number;
  advice: string;
}

export interface SleepSession {
  id: string;
  start_time: string;
  end_time: string;
  duration_secs: number;
  mode: string;
  sleep_reason: string;
  wake_source: string;
  wake_source_friendly: string;
  wake_advice: string;
  energy_drain_mwh: number | null;
  drain_percent: number | null;
  drain_rate_per_hour: number | null;
  drips_percent: number | null;
  bios_init_ms: number | null;
  driver_init_ms: number | null;
  wake_duration_ms: number | null;
  is_abnormal: boolean;
  offenders: SleepOffender[];
}

export interface WakeDevice {
  name: string;
  friendly_name: string;
  advice: string;
}

export interface SleepDiagnosticsData {
  capabilities: SleepCapabilities;
  requires_elevation_for_s0ix: boolean;
  source_kind: string;
  sessions: SleepSession[];
  top_offenders: SleepOffender[];
  wake_armed_devices: WakeDevice[];
  wake_timers: string[];
  summary_notice: string | null;
}

export interface PowerRequestItem {
  category: string;
  entry_type: string;
  target: string;
  reason: string;
}

export interface PowerRequestsData {
  requires_elevation: boolean;
  items: PowerRequestItem[];
  raw_notice: string | null;
  scanned_at_ms: number;
}

/* ============================================================================
 * v0.2.0 治本闭环与自动省电契约（与 Rust 后端 snake_case 1:1 匹配）
 * ========================================================================== */

export interface AutomationConfig {
  auto_refresh_enabled: boolean;
  ac_refresh_hz: number;
  dc_refresh_hz: number;
  skip_refresh_in_fullscreen: boolean;
  auto_scheme_enabled: boolean;
  ac_scheme_guid: string | null;
  dc_scheme_guid: string | null;
  close_to_tray: boolean;
  start_minimized: boolean;
  sleep_drain_alert_enabled: boolean;
  sleep_drain_alert_threshold_pct_per_hr: number;
  charger_underpower_alert_enabled: boolean;
}

export interface DisplayRefreshState {
  device_name: string;
  width: number;
  height: number;
  current_hz: number;
  supported_hz: number[];
}

export interface PowerSchemeInfo {
  guid: string;
  name: string;
  is_active: boolean;
}

export interface PolicyOption {
  index: number;
  label: string;
}

export interface CpuBoostState {
  ac_index: number;
  dc_index: number;
  ac_label: string;
  dc_label: string;
  available_modes: PolicyOption[];
}

export interface ManageableWakeDevice {
  name: string;
  friendly_name: string;
  category: string;
  advice: string;
  wake_enabled: boolean;
}

export type SleepPolicyKey =
  | "standby_network"
  | "hibernate_after"
  | "wake_timers"
  | "lid_action";

export interface SleepDoctorStatus {
  supports_s0ix: boolean;
  supports_hibernate: boolean;
  standby_network_ac: number | null;
  standby_network_dc: number | null;
  hibernate_after_ac_secs: number | null;
  hibernate_after_dc_secs: number | null;
  wake_timers_ac: number | null;
  wake_timers_dc: number | null;
  lid_action_ac: number | null;
  lid_action_dc: number | null;
  has_backup: boolean;
}

export interface PowerRequestOverride {
  caller_type: string;
  target: string;
  request_types: string[];
}

export type KeepAwakeMode = "off" | "indefinite" | "timed" | "process" | string;

export interface KeepAwakeStatus {
  active: boolean;
  mode: KeepAwakeMode;
  keep_display_on: boolean;
  stop_on_battery: boolean;
  target_process: string | null;
  remaining_secs: number | null;
  started_at_ms: number | null;
}

export interface KeepAwakeRequest {
  mode: KeepAwakeMode;
  duration_mins?: number | null;
  target_process?: string | null;
  keep_display_on: boolean;
  stop_on_battery: boolean;
}
