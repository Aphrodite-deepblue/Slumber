import { invoke } from "@tauri-apps/api/core";
import type {
  BatteryReportData,
  LiveBatterySnapshot,
  PowerRequestsData,
  SleepDiagnosticsData,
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
