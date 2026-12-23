import { invoke } from "@tauri-apps/api/core";
import type {
  AutomationConfig,
  BatteryReportData,
  CpuBoostState,
  DisplayRefreshState,
  KeepAwakeRequest,
  KeepAwakeStatus,
  LiveBatterySnapshot,
  ManageableWakeDevice,
  PowerRequestOverride,
  PowerRequestsData,
  PowerSchemeInfo,
  SleepDiagnosticsData,
  SleepDoctorStatus,
  SleepPolicyKey,
  SystemContext,
} from "../types/slumber";

function formatInvokeError(command: string, err: unknown): Error {
  const message =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : JSON.stringify(err);
  return new Error(`[${command}] ${message}`);
}

async function callCommand<T>(
  command: string,
  args?: Record<string, unknown>,
): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (err) {
    throw formatInvokeError(command, err);
  }
}

/* ============================================================================
 * v0.1.0 基础只读诊断与提权命令
 * ========================================================================== */

export function getSystemContext(): Promise<SystemContext> {
  return callCommand<SystemContext>("get_system_context");
}

export function getLiveBattery(): Promise<LiveBatterySnapshot> {
  return callCommand<LiveBatterySnapshot>("get_live_battery");
}

export function getBatteryReport(): Promise<BatteryReportData> {
  return callCommand<BatteryReportData>("get_battery_report");
}

export function getSleepDiagnostics(): Promise<SleepDiagnosticsData> {
  return callCommand<SleepDiagnosticsData>("get_sleep_diagnostics");
}

export function parseSleepstudyXml(
  xmlContent: string,
): Promise<SleepDiagnosticsData> {
  return callCommand<SleepDiagnosticsData>("parse_sleepstudy_xml", {
    xmlContent,
  });
}

export function getPowerRequests(): Promise<PowerRequestsData> {
  return callCommand<PowerRequestsData>("get_power_requests");
}

export function restartAsAdmin(): Promise<void> {
  return callCommand<void>("restart_as_admin");
}

/* ============================================================================
 * v0.2.0 自动化配置、显示器刷新率、电源方案与 CPU 睿频
 * ========================================================================== */

export function getAutomationConfig(): Promise<AutomationConfig> {
  return callCommand<AutomationConfig>("get_automation_config");
}

export function saveAutomationConfig(config: AutomationConfig): Promise<void> {
  return callCommand<void>("save_automation_config", { config });
}

export function getDisplayRefreshState(): Promise<DisplayRefreshState> {
  return callCommand<DisplayRefreshState>("get_display_refresh_state");
}

export function setDisplayRefreshRate(
  targetHz: number,
): Promise<DisplayRefreshState> {
  return callCommand<DisplayRefreshState>("set_display_refresh_rate", {
    targetHz,
  });
}

export function listPowerSchemes(): Promise<PowerSchemeInfo[]> {
  return callCommand<PowerSchemeInfo[]>("list_power_schemes");
}

export function setActivePowerScheme(guid: string): Promise<void> {
  return callCommand<void>("set_active_power_scheme", { guid });
}

export function getCpuBoostState(): Promise<CpuBoostState> {
  return callCommand<CpuBoostState>("get_cpu_boost_state");
}

export function setCpuBoostMode(
  acIndex: number | null,
  dcIndex: number | null,
): Promise<CpuBoostState> {
  return callCommand<CpuBoostState>("set_cpu_boost_mode", {
    acIndex,
    dcIndex,
  });
}

/* ============================================================================
 * v0.2.0 外设唤醒控制、睡眠医生与电源锁忽略规则
 * ========================================================================== */

export function listManageableWakeDevices(): Promise<ManageableWakeDevice[]> {
  return callCommand<ManageableWakeDevice[]>("list_manageable_wake_devices");
}

export function setDeviceWakeEnabled(
  deviceName: string,
  enabled: boolean,
): Promise<void> {
  return callCommand<void>("set_device_wake_enabled", {
    deviceName,
    enabled,
  });
}

export function getSleepDoctorStatus(): Promise<SleepDoctorStatus> {
  return callCommand<SleepDoctorStatus>("get_sleep_doctor_status");
}

export function updateSleepPolicy(
  policyKey: SleepPolicyKey | string,
  acValue: number | null,
  dcValue: number | null,
): Promise<SleepDoctorStatus> {
  return callCommand<SleepDoctorStatus>("update_sleep_policy", {
    policyKey,
    acValue,
    dcValue,
  });
}

export function setHibernateEnabled(
  enabled: boolean,
): Promise<SleepDoctorStatus> {
  return callCommand<SleepDoctorStatus>("set_hibernate_enabled", { enabled });
}

export function applySleepDoctorPreset(): Promise<SleepDoctorStatus> {
  return callCommand<SleepDoctorStatus>("apply_sleep_doctor_preset");
}

export function restorePolicyBackup(): Promise<SleepDoctorStatus> {
  return callCommand<SleepDoctorStatus>("restore_policy_backup");
}

export function listRequestOverrides(): Promise<PowerRequestOverride[]> {
  return callCommand<PowerRequestOverride[]>("list_request_overrides");
}

export function addRequestOverride(
  callerType: string,
  target: string,
  requestTypes: string[],
): Promise<void> {
  return callCommand<void>("add_request_override", {
    callerType,
    target,
    requestTypes,
  });
}

export function removeRequestOverride(
  callerType: string,
  target: string,
): Promise<void> {
  return callCommand<void>("remove_request_override", {
    callerType,
    target,
  });
}

/* ============================================================================
 * v0.2.0 Keep Awake 临时常亮与开机自启
 * ========================================================================== */

export function getKeepAwakeStatus(): Promise<KeepAwakeStatus> {
  return callCommand<KeepAwakeStatus>("get_keep_awake_status");
}

export function setKeepAwake(
  request: KeepAwakeRequest,
): Promise<KeepAwakeStatus> {
  return callCommand<KeepAwakeStatus>("set_keep_awake", {
    request: {
      mode: request.mode,
      duration_mins: request.duration_mins ?? null,
      target_process: request.target_process ?? null,
      keep_display_on: request.keep_display_on,
      stop_on_battery: request.stop_on_battery,
    },
  });
}

export function listRunningProcesses(): Promise<string[]> {
  return callCommand<string[]>("list_running_processes");
}

export function getAutostartEnabled(): Promise<boolean> {
  return callCommand<boolean>("get_autostart_enabled");
}

export function setAutostartEnabled(enabled: boolean): Promise<boolean> {
  return callCommand<boolean>("set_autostart_enabled", { enabled });
}
