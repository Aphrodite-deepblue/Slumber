import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type * as echarts from "echarts";
import {
  CheckCircle2,
  FileUp,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Undo2,
} from "lucide-react";
import EChartBox from "../components/EChartBox";
import ElevationBanner from "../components/ElevationBanner";
import {
  applySleepDoctorPreset,
  getSleepDiagnostics,
  getSleepDoctorStatus,
  listManageableWakeDevices,
  parseSleepstudyXml,
  restorePolicyBackup,
  setDeviceWakeEnabled,
  setHibernateEnabled,
  updateSleepPolicy,
} from "../services/api";
import type {
  ManageableWakeDevice,
  SleepDiagnosticsData,
  SleepDoctorStatus,
  SleepPolicyKey,
  SleepSession,
} from "../types/slumber";

interface SleepStudyPageProps {
  theme: "dark" | "light";
  isElevated: boolean;
  onRestartAdmin: () => void;
}

type ChartMetric = "drain_rate" | "wake_ms" | "drips";
type InspectorTab = "session" | "offenders" | "devices" | "doctor";

interface PolicyChoice {
  value: number;
  label: string;
}

const STANDBY_NETWORK_OPTIONS: PolicyChoice[] = [
  { value: 0, label: "禁用" },
  { value: 1, label: "启用" },
  { value: 2, label: "由 Windows 管理" },
];

const HIBERNATE_AFTER_OPTIONS: PolicyChoice[] = [
  { value: 0, label: "从不" },
  { value: 900, label: "15 分钟" },
  { value: 1800, label: "30 分钟" },
  { value: 3600, label: "60 分钟" },
  { value: 7200, label: "120 分钟" },
];

const WAKE_TIMERS_OPTIONS: PolicyChoice[] = [
  { value: 0, label: "禁用" },
  { value: 1, label: "启用" },
  { value: 2, label: "仅重要" },
];

const LID_ACTION_OPTIONS: PolicyChoice[] = [
  { value: 0, label: "不操作" },
  { value: 1, label: "睡眠" },
  { value: 2, label: "休眠" },
  { value: 3, label: "关机" },
];

function formatDuration(secs: number): string {
  if (!Number.isFinite(secs) || secs <= 0) return "0m";
  const totalMinutes = Math.round(secs / 60);
  if (totalMinutes < 1) return `${Math.round(secs)}s`;
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

function formatShortTime(raw: string): string {
  if (!raw) return "--";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw.replace("T", " ").slice(5, 16);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  return `${mm}-${dd} ${hh}:${mi}`;
}

function formatFullTime(raw: string): string {
  if (!raw) return "--";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw.replace("T", " ").slice(0, 19);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss}`;
}

function formatMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "--";
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)} s`;
  return `${Math.round(ms)} ms`;
}

function buildDynamicOptions(
  base: PolicyChoice[],
  current: number | null,
  unitType: "enum" | "secs",
): PolicyChoice[] {
  if (current === null || current === undefined) return base;
  if (base.some((o) => o.value === current)) return base;
  const label =
    unitType === "secs"
      ? current >= 60
        ? `${Math.round(current / 60)} 分钟 (当前)`
        : `${current} 秒 (当前)`
      : `自定义 (${current})`;
  return [...base, { value: current, label }];
}

function FluentToggle({
  checked,
  disabled,
  loading,
  isDark,
  onChange,
  ariaLabel,
}: {
  checked: boolean;
  disabled?: boolean;
  loading?: boolean;
  isDark: boolean;
  onChange: () => void;
  ariaLabel: string;
}) {
  const thumbOnColor = isDark ? "#0b0c0e" : "#ffffff";
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled || loading}
      onClick={onChange}
      className="relative inline-flex h-[18px] w-[34px] shrink-0 items-center rounded-full border transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50"
      style={{
        backgroundColor: checked ? "var(--accent)" : "var(--bg-control)",
        borderColor: checked ? "transparent" : "var(--border-strong)",
        cursor: disabled || loading ? "not-allowed" : "pointer",
      }}
    >
      {loading ? (
        <Loader2
          className="mx-auto h-3 w-3 animate-spin"
          style={{ color: checked ? thumbOnColor : "var(--text-secondary)" }}
        />
      ) : (
        <span
          className="inline-block h-[12px] w-[12px] rounded-full transition-transform duration-150"
          style={{
            transform: checked ? "translateX(18px)" : "translateX(2px)",
            backgroundColor: checked ? thumbOnColor : "var(--text-secondary)",
          }}
        />
      )}
    </button>
  );
}

export default function SleepStudyPage({
  theme,
  isElevated,
  onRestartAdmin,
}: SleepStudyPageProps) {
  const isDark = theme === "dark";

  const [data, setData] = useState<SleepDiagnosticsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [importedFileName, setImportedFileName] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [onlyAbnormal, setOnlyAbnormal] = useState(false);
  const [chartMetric, setChartMetric] = useState<ChartMetric>("drain_rate");
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("session");

  // 唤醒外设治本状态
  const [wakeDevices, setWakeDevices] = useState<ManageableWakeDevice[]>([]);
  const [wakeLoading, setWakeLoading] = useState(false);
  const [wakeError, setWakeError] = useState<string | null>(null);
  const [togglingDevice, setTogglingDevice] = useState<string | null>(null);
  const [wakeFeedback, setWakeFeedback] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  // 睡眠医生治本状态
  const [doctorStatus, setDoctorStatus] = useState<SleepDoctorStatus | null>(
    null,
  );
  const [doctorLoading, setDoctorLoading] = useState(false);
  const [doctorError, setDoctorError] = useState<string | null>(null);
  const [doctorBusy, setDoctorBusy] = useState<string | null>(null);
  const [doctorFeedback, setDoctorFeedback] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const requestSeqRef = useRef(0);
  const wakeSeqRef = useRef(0);
  const doctorSeqRef = useRef(0);

  const applyDiagnosticsResult = useCallback(
    (result: SleepDiagnosticsData, fileName: string | null) => {
      setData(result);
      setImportedFileName(fileName);

      const firstTarget =
        result.sessions.find((s) => s.is_abnormal) ?? result.sessions[0];
      setSelectedId(firstTarget ? firstTarget.id : null);

      const hasDrips = result.sessions.some(
        (s) => s.drips_percent !== null && s.drips_percent !== undefined,
      );
      const hasWakeMs = result.sessions.some(
        (s) => s.wake_duration_ms !== null && s.wake_duration_ms !== undefined,
      );
      const drainCount = result.sessions.filter(
        (s) =>
          s.drain_rate_per_hour !== null && s.drain_rate_per_hour !== undefined,
      ).length;
      if (hasDrips) {
        setChartMetric("drain_rate");
      } else if (
        hasWakeMs &&
        drainCount < Math.ceil(result.sessions.length * 0.5)
      ) {
        setChartMetric("wake_ms");
      } else if (drainCount > 0) {
        setChartMetric("drain_rate");
      } else if (hasWakeMs) {
        setChartMetric("wake_ms");
      } else {
        setChartMetric("drain_rate");
      }
    },
    [],
  );

  const loadDiagnostics = useCallback(
    async (isManual = false) => {
      const reqId = ++requestSeqRef.current;
      try {
        if (isManual) setRefreshing(true);
        else setLoading(true);
        setError(null);
        const result = await getSleepDiagnostics();
        if (reqId !== requestSeqRef.current) return;
        applyDiagnosticsResult(result, null);
      } catch (err) {
        if (reqId !== requestSeqRef.current) return;
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (reqId === requestSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [applyDiagnosticsResult],
  );

  const loadWakeDevices = useCallback(async () => {
    const reqId = ++wakeSeqRef.current;
    setWakeLoading(true);
    setWakeError(null);
    try {
      const list = await listManageableWakeDevices();
      if (reqId !== wakeSeqRef.current) return;
      const sorted = [...list].sort((a, b) => {
        if (a.wake_enabled !== b.wake_enabled) {
          return a.wake_enabled ? -1 : 1;
        }
        return (a.friendly_name || a.name).localeCompare(
          b.friendly_name || b.name,
        );
      });
      setWakeDevices(sorted);
    } catch (err) {
      if (reqId !== wakeSeqRef.current) return;
      setWakeError(err instanceof Error ? err.message : String(err));
    } finally {
      if (reqId === wakeSeqRef.current) {
        setWakeLoading(false);
      }
    }
  }, []);

  const loadSleepDoctor = useCallback(async () => {
    const reqId = ++doctorSeqRef.current;
    setDoctorLoading(true);
    setDoctorError(null);
    try {
      const status = await getSleepDoctorStatus();
      if (reqId !== doctorSeqRef.current) return;
      setDoctorStatus(status);
    } catch (err) {
      if (reqId !== doctorSeqRef.current) return;
      setDoctorError(err instanceof Error ? err.message : String(err));
    } finally {
      if (reqId === doctorSeqRef.current) {
        setDoctorLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadDiagnostics(false);
    void loadWakeDevices();
    void loadSleepDoctor();
  }, [loadDiagnostics, loadWakeDevices, loadSleepDoctor, isElevated]);

  const handleToggleWakeDevice = async (dev: ManageableWakeDevice) => {
    if (!isElevated) {
      setWakeFeedback({
        type: "err",
        text: "切换外设唤醒权限需要管理员权限，请先点击上方提权重启。",
      });
      return;
    }
    const targetEnabled = !dev.wake_enabled;
    setTogglingDevice(dev.name);
    setWakeFeedback(null);
    try {
      await setDeviceWakeEnabled(dev.name, targetEnabled);
      await loadWakeDevices();
      setWakeFeedback({
        type: "ok",
        text: `已${targetEnabled ? "允许" : "禁止"}「${dev.friendly_name || dev.name}」唤醒计算机`,
      });
    } catch (err) {
      setWakeFeedback({
        type: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setTogglingDevice(null);
    }
  };

  const handlePolicyChange = async (
    policyKey: SleepPolicyKey,
    side: "ac" | "dc",
    rawValue: string,
  ) => {
    if (!isElevated) {
      setDoctorFeedback({
        type: "err",
        text: "修改系统电源策略需要管理员权限，请先提权重启。",
      });
      return;
    }
    const num = Number(rawValue);
    if (!Number.isFinite(num)) return;

    const busyKey = `${policyKey}:${side}`;
    setDoctorBusy(busyKey);
    setDoctorFeedback(null);
    try {
      const updated = await updateSleepPolicy(
        policyKey,
        side === "ac" ? num : null,
        side === "dc" ? num : null,
      );
      setDoctorStatus(updated);
      setDoctorFeedback({
        type: "ok",
        text: `已更新${side === "ac" ? "插电 (AC)" : "电池 (DC)"}策略并立即生效`,
      });
    } catch (err) {
      setDoctorFeedback({
        type: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setDoctorBusy(null);
    }
  };

  const handleEnableHibernate = async () => {
    if (!isElevated) {
      setDoctorFeedback({
        type: "err",
        text: "开启系统休眠需要管理员权限，请先提权重启。",
      });
      return;
    }
    setDoctorBusy("hibernate_enable");
    setDoctorFeedback(null);
    try {
      const updated = await setHibernateEnabled(true);
      setDoctorStatus(updated);
      setDoctorFeedback({
        type: "ok",
        text: "已开启 Windows 休眠（S4）支持",
      });
    } catch (err) {
      setDoctorFeedback({
        type: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setDoctorBusy(null);
    }
  };

  const handleApplyPreset = async () => {
    if (!isElevated) {
      setDoctorFeedback({
        type: "err",
        text: "一键应用防背包发烫方案需要管理员权限，请先提权重启。",
      });
      return;
    }
    setDoctorBusy("preset");
    setDoctorFeedback(null);
    try {
      const updated = await applySleepDoctorPreset();
      setDoctorStatus(updated);
      setDoctorFeedback({
        type: "ok",
        text: "已应用防背包发烫方案，原始策略已自动备份",
      });
    } catch (err) {
      setDoctorFeedback({
        type: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setDoctorBusy(null);
    }
  };

  const handleRestoreBackup = async () => {
    if (!isElevated) {
      setDoctorFeedback({
        type: "err",
        text: "恢复修改前默认设置需要管理员权限，请先提权重启。",
      });
      return;
    }
    setDoctorBusy("restore");
    setDoctorFeedback(null);
    try {
      const updated = await restorePolicyBackup();
      setDoctorStatus(updated);
      setDoctorFeedback({
        type: "ok",
        text: "已恢复修改前的原始电源策略",
      });
    } catch (err) {
      setDoctorFeedback({
        type: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setDoctorBusy(null);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    const reqId = ++requestSeqRef.current;
    try {
      setRefreshing(true);
      setError(null);
      const xmlText = await file.text();
      const parsed = await parseSleepstudyXml(xmlText);
      if (reqId !== requestSeqRef.current) return;
      applyDiagnosticsResult(parsed, file.name);
    } catch (err) {
      if (reqId !== requestSeqRef.current) return;
      setError(
        `导入 XML 失败：${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      if (reqId === requestSeqRef.current) {
        setRefreshing(false);
      }
    }
  };

  const handleRefreshAll = () => {
    void loadDiagnostics(true);
    void loadWakeDevices();
    void loadSleepDoctor();
  };

  const filteredSessions = useMemo(() => {
    const list = data?.sessions ?? [];
    return onlyAbnormal ? list.filter((s) => s.is_abnormal) : list;
  }, [data, onlyAbnormal]);

  const selectedSession: SleepSession | null = useMemo(() => {
    if (filteredSessions.length === 0) return null;
    return (
      filteredSessions.find((s) => s.id === selectedId) ?? filteredSessions[0]
    );
  }, [filteredSessions, selectedId]);

  const summaryStats = useMemo(() => {
    const sessions = data?.sessions ?? [];
    const total = sessions.length;
    const abnormalCount = sessions.filter((s) => s.is_abnormal).length;
    const avgDurationSecs =
      total > 0
        ? sessions.reduce((acc, s) => acc + s.duration_secs, 0) / total
        : 0;
    const drainList = sessions.filter(
      (s) =>
        s.drain_rate_per_hour !== null && s.drain_rate_per_hour !== undefined,
    );
    const avgDrainRate =
      drainList.length > 0
        ? drainList.reduce((acc, s) => acc + (s.drain_rate_per_hour ?? 0), 0) /
          drainList.length
        : null;
    const wakeList = sessions.filter(
      (s) => s.wake_duration_ms !== null && s.wake_duration_ms !== undefined,
    );
    const avgWakeMs =
      wakeList.length > 0
        ? wakeList.reduce((acc, s) => acc + (s.wake_duration_ms ?? 0), 0) /
          wakeList.length
        : null;
    const dripsList = sessions.filter(
      (s) => s.drips_percent !== null && s.drips_percent !== undefined,
    );
    const avgDrips =
      dripsList.length > 0
        ? dripsList.reduce((acc, s) => acc + (s.drips_percent ?? 0), 0) /
          dripsList.length
        : null;
    return {
      total,
      abnormalCount,
      avgDurationSecs,
      avgDrainRate,
      avgWakeMs,
      avgDrips,
      hasDrain: drainList.length > 0,
      hasWakeMs: wakeList.length > 0,
      hasDrips: dripsList.length > 0,
      topOffender: data?.top_offenders[0] ?? null,
    };
  }, [data]);

  const wakeArmedCount = useMemo(
    () => wakeDevices.filter((d) => d.wake_enabled).length,
    [wakeDevices],
  );

  const chartSessions = useMemo(() => {
    const sessions = data?.sessions ?? [];
    if (sessions.length === 0) return [];
    const sorted = [...sessions].sort((a, b) => {
      const ta = new Date(a.start_time).getTime();
      const tb = new Date(b.start_time).getTime();
      if (!Number.isNaN(ta) && !Number.isNaN(tb)) return ta - tb;
      return a.start_time.localeCompare(b.start_time);
    });
    return sorted.slice(-18);
  }, [data]);

  const chartOption = useMemo<echarts.EChartsOption>(() => {
    const axisColor = isDark ? "#9696a0" : "#62626b";
    const gridColor = isDark
      ? "rgba(255, 255, 255, 0.06)"
      : "rgba(0, 0, 0, 0.065)";
    const tooltipBg = isDark ? "#1c1c20" : "#ffffff";
    const tooltipBorder = isDark
      ? "rgba(255, 255, 255, 0.14)"
      : "rgba(0, 0, 0, 0.12)";
    const tooltipText = isDark ? "#f2f2f5" : "#18181b";
    const uiFont =
      "'Segoe UI Variable Text', 'Segoe UI', 'Noto Sans SC', 'Microsoft YaHei UI', sans-serif";

    let lineName = "耗电速率 (%/h)";
    let lineUnit = "%/h";
    let lineColor = isDark ? "#ebb043" : "#b06d00";
    let lineValues: (number | null)[] = chartSessions.map((s) =>
      s.drain_rate_per_hour !== null && s.drain_rate_per_hour !== undefined
        ? Number(s.drain_rate_per_hour.toFixed(2))
        : null,
    );

    if (chartMetric === "wake_ms") {
      lineName = "唤醒耗时 (ms)";
      lineUnit = "ms";
      lineColor = isDark ? "#4cc2ff" : "#0067c0";
      lineValues = chartSessions.map((s) =>
        s.wake_duration_ms !== null && s.wake_duration_ms !== undefined
          ? Math.round(s.wake_duration_ms)
          : null,
      );
    } else if (chartMetric === "drips") {
      lineName = "DRIPS (%)";
      lineUnit = "%";
      lineColor = isDark ? "#3fd293" : "#0d855b";
      lineValues = chartSessions.map((s) =>
        s.drips_percent !== null && s.drips_percent !== undefined
          ? Number(s.drips_percent.toFixed(1))
          : null,
      );
    }

    return {
      animationDuration: 220,
      grid: { top: 26, left: 46, right: 48, bottom: 24 },
      tooltip: {
        trigger: "axis",
        backgroundColor: tooltipBg,
        borderColor: tooltipBorder,
        borderWidth: 1,
        textStyle: { color: tooltipText, fontSize: 12.5, fontFamily: uiFont },
        formatter: (params: unknown) => {
          const list = Array.isArray(params) ? params : [params];
          const idx = (list[0] as { dataIndex?: number })?.dataIndex ?? 0;
          const s = chartSessions[idx];
          if (!s) return "";
          return `
            <div style="font-family:${uiFont};font-variant-numeric:tabular-nums;font-size:12.5px;line-height:1.6;">
              <div style="color:${axisColor};font-size:12px;margin-bottom:2px;">${formatFullTime(s.start_time)}</div>
              <div>时长 <b>${formatDuration(s.duration_secs)}</b> · ${s.wake_source_friendly || s.wake_source}</div>
              ${s.drain_rate_per_hour !== null ? `<div>耗电 <b>${s.drain_rate_per_hour.toFixed(2)} %/h</b></div>` : ""}
              ${s.wake_duration_ms !== null ? `<div>唤醒耗时 <b>${formatMs(s.wake_duration_ms)}</b></div>` : ""}
              ${s.drips_percent !== null ? `<div>DRIPS <b>${s.drips_percent.toFixed(1)}%</b></div>` : ""}
            </div>
          `;
        },
      },
      xAxis: {
        type: "category",
        data: chartSessions.map((s) => formatShortTime(s.start_time)),
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: {
          color: axisColor,
          fontSize: 12,
          fontFamily: uiFont,
          hideOverlap: true,
        },
      },
      yAxis: [
        {
          type: "value",
          name: "小时",
          splitNumber: 3,
          nameTextStyle: { color: axisColor, fontSize: 12, fontFamily: uiFont },
          splitLine: { lineStyle: { color: gridColor } },
          axisLabel: {
            color: axisColor,
            fontSize: 12,
            fontFamily: uiFont,
          },
        },
        {
          type: "value",
          name: lineUnit,
          splitNumber: 3,
          min: chartMetric === "drips" ? 0 : undefined,
          max: chartMetric === "drips" ? 100 : undefined,
          nameTextStyle: { color: axisColor, fontSize: 12, fontFamily: uiFont },
          splitLine: { show: false },
          axisLabel: {
            color: axisColor,
            fontSize: 12,
            fontFamily: uiFont,
          },
        },
      ],
      series: [
        {
          name: "睡眠时长 (h)",
          type: "bar",
          barMaxWidth: 20,
          data: chartSessions.map((s) => ({
            value: Number((s.duration_secs / 3600).toFixed(2)),
            itemStyle: {
              color: s.is_abnormal
                ? isDark
                  ? "rgba(232, 106, 138, 0.72)"
                  : "rgba(201, 59, 91, 0.72)"
                : isDark
                  ? "rgba(76, 194, 255, 0.36)"
                  : "rgba(0, 103, 192, 0.32)",
              borderRadius: [2, 2, 0, 0],
            },
          })),
        },
        {
          name: lineName,
          type: "line",
          yAxisIndex: 1,
          smooth: false,
          connectNulls: false,
          symbol: "circle",
          symbolSize: 5,
          lineStyle: { width: 1.6, color: lineColor },
          itemStyle: { color: lineColor },
          data: lineValues,
        },
      ],
    };
  }, [chartSessions, chartMetric, isDark]);

  const engineLabel = importedFileName
    ? `XML 预览 · ${importedFileName}`
    : data?.capabilities.active_mode === "s0ix"
      ? "Modern Standby (S0ix)"
      : data?.capabilities.active_mode === "s3"
        ? "传统待机 (S3)"
        : "睡眠诊断";

  const selectStyle: React.CSSProperties = {
    backgroundColor: "var(--bg-control)",
    borderColor: "var(--border-hairline)",
    color: "var(--text-primary)",
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <input
        ref={fileInputRef}
        type="file"
        accept=".xml"
        onChange={handleFileChange}
        className="hidden"
      />

      {/* 顶部紧凑 38px 命令工具条 */}
      <div
        className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3.5 py-1.5"
        style={{ borderColor: "var(--border-hairline)" }}
      >
        <div className="flex items-center gap-3 text-[13px]">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{
                backgroundColor: importedFileName
                  ? "var(--sem-violet)"
                  : "var(--accent)",
              }}
            />
            {engineLabel}
          </span>
          {data && !importedFileName && (
            <span className="hidden text-[12px] text-[var(--text-muted)] md:inline">
              {[
                data.capabilities.supports_s0ix ? "S0ix" : null,
                data.capabilities.supports_s3 ? "S3" : null,
                data.capabilities.supports_hibernate ? "S4 休眠" : null,
              ]
                .filter(Boolean)
                .join(" / ") || "基础日志"}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* 图表折线指标分段器 */}
          <div className="slumber-segmented">
            <button
              type="button"
              data-active={chartMetric === "drain_rate"}
              onClick={() => setChartMetric("drain_rate")}
              className="slumber-segmented-item"
            >
              耗电率
            </button>
            <button
              type="button"
              data-active={chartMetric === "wake_ms"}
              onClick={() => setChartMetric("wake_ms")}
              className="slumber-segmented-item"
            >
              唤醒耗时
            </button>
            {summaryStats.hasDrips && (
              <button
                type="button"
                data-active={chartMetric === "drips"}
                onClick={() => setChartMetric("drips")}
                className="slumber-segmented-item"
              >
                DRIPS
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setOnlyAbnormal((v) => !v)}
            className="slumber-btn"
            style={
              onlyAbnormal
                ? {
                    borderColor: "var(--accent-border)",
                    backgroundColor: "var(--accent-bg)",
                    color: "var(--accent)",
                  }
                : undefined
            }
          >
            仅异常 ({summaryStats.abnormalCount})
          </button>

          {importedFileName && (
            <button
              type="button"
              onClick={() => void loadDiagnostics(true)}
              disabled={refreshing}
              className="slumber-btn"
            >
              <RotateCcw className="h-3 w-3" />
              返回本机
            </button>
          )}

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={refreshing}
            className="slumber-btn"
          >
            <FileUp className="h-3 w-3" />
            导入 XML
          </button>

          <button
            type="button"
            onClick={handleRefreshAll}
            disabled={refreshing || loading}
            className="slumber-btn"
          >
            <RefreshCw
              className={`h-3 w-3 ${refreshing ? "animate-spin" : ""}`}
            />
            刷新
          </button>
        </div>
      </div>

      {/* S0ix 提权 InfoBar / 错误条 */}
      {((!importedFileName &&
        data?.requires_elevation_for_s0ix &&
        !isElevated) ||
        error) && (
        <div
          className="shrink-0 space-y-2 border-b px-3.5 py-2"
          style={{ borderColor: "var(--border-hairline)" }}
        >
          {!importedFileName &&
            data?.requires_elevation_for_s0ix &&
            !isElevated && (
              <ElevationBanner
                title="检测到 Modern Standby (S0ix)"
                description="管理员权限可读取完整 powercfg /sleepstudy 报告与 DRIPS 占比，当前展示基础事件日志。"
                onRestart={onRestartAdmin}
              />
            )}
          {error && (
            <div className="text-[12px]" style={{ color: "var(--sem-rose)" }}>
              采集异常：{error}
            </div>
          )}
        </div>
      )}

      {/* 上半区：紧凑趋势图 + 右侧无边框 KPI 摘要 */}
      <div
        className="flex shrink-0 flex-col border-b lg:flex-row"
        style={{ borderColor: "var(--border-hairline)" }}
      >
        <div className="min-w-0 flex-1 px-3 py-2">
          {chartSessions.length > 0 ? (
            <EChartBox option={chartOption} height={156} theme={theme} />
          ) : (
            <div className="flex h-[156px] items-center justify-center text-[12px] text-[var(--text-muted)]">
              {loading ? "正在解析系统睡眠与唤醒日志..." : "暂无睡眠会话趋势数据"}
            </div>
          )}
        </div>

        <div
          className="grid shrink-0 grid-cols-4 border-t px-4 py-3 lg:w-[360px] lg:grid-cols-2 lg:gap-x-4 lg:gap-y-3 lg:border-t-0 lg:border-l"
          style={{ borderColor: "var(--border-hairline)" }}
        >
          <div>
            <div className="text-[12px] font-medium text-[var(--text-muted)]">
              睡眠会话
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="metric-value text-[var(--text-primary)]">
                {summaryStats.total}
              </span>
              <span className="text-[12px] text-[var(--text-muted)]">·</span>
              <span
                className="tnum text-[12.5px] font-semibold"
                style={{
                  color:
                    summaryStats.abnormalCount > 0
                      ? "var(--sem-rose)"
                      : "var(--sem-green)",
                }}
              >
                {summaryStats.abnormalCount > 0
                  ? `${summaryStats.abnormalCount} 异常`
                  : "全部正常"}
              </span>
            </div>
          </div>

          <div>
            <div className="text-[12px] font-medium text-[var(--text-muted)]">
              平均时长
            </div>
            <div className="metric-value mt-1 text-[var(--text-primary)]">
              {summaryStats.total > 0
                ? formatDuration(summaryStats.avgDurationSecs)
                : "--"}
            </div>
          </div>

          <div>
            <div className="text-[12px] font-medium text-[var(--text-muted)]">
              {summaryStats.avgDrainRate !== null
                ? "平均耗电率"
                : summaryStats.avgDrips !== null
                  ? "平均 DRIPS"
                  : "平均唤醒耗时"}
            </div>
            <div className="metric-value mt-1 text-[var(--text-primary)]">
              {summaryStats.avgDrainRate !== null
                ? `${summaryStats.avgDrainRate.toFixed(2)} %/h`
                : summaryStats.avgDrips !== null
                  ? `${summaryStats.avgDrips.toFixed(1)}%`
                  : formatMs(summaryStats.avgWakeMs)}
            </div>
          </div>

          <div>
            <div className="text-[12px] font-medium text-[var(--text-muted)]">
              主要唤醒源
            </div>
            <div
              className="mt-1.5 truncate text-[13px] font-semibold text-[var(--text-primary)]"
              title={
                summaryStats.topOffender?.friendly_name ||
                summaryStats.topOffender?.name ||
                "无明显异常"
              }
            >
              {summaryStats.topOffender?.friendly_name ||
                summaryStats.topOffender?.name ||
                "无明显异常"}
            </div>
          </div>
        </div>
      </div>

      {/* 下半主体：Argus Master-Detail（左侧高清晰表 + 右侧 340px 4 格检查器） */}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* 左侧高密度会话表 */}
        <div className="min-h-0 flex-1 overflow-y-auto">
          <table className="w-full border-collapse text-left text-[13px]">
            <thead
              className="sticky top-0 z-10 border-b text-[12px] font-medium text-[var(--text-muted)]"
              style={{
                backgroundColor: "var(--bg-surface)",
                borderColor: "var(--border-hairline)",
              }}
            >
              <tr>
                <th className="py-2 pl-4 pr-2 font-medium">开始时间</th>
                <th className="px-2 py-2 text-right font-medium">时长</th>
                <th className="px-2 py-2 text-right font-medium">耗电率</th>
                <th className="px-3 py-2 font-medium">唤醒来源</th>
                <th className="py-2 pl-2 pr-4 text-right font-medium">
                  {summaryStats.hasDrips ? "DRIPS 占比" : "唤醒耗时"}
                </th>
              </tr>
            </thead>
            <tbody>
              {filteredSessions.length === 0 ? (
                <tr>
                  <td
                    colSpan={5}
                    className="py-12 text-center text-[13px] text-[var(--text-muted)]"
                  >
                    {loading
                      ? "正在加载睡眠记录..."
                      : onlyAbnormal
                        ? "无异常睡眠会话"
                        : "暂无睡眠记录"}
                  </td>
                </tr>
              ) : (
                filteredSessions.map((s) => {
                  const isSelected = selectedSession?.id === s.id;
                  const drainBg =
                    s.drain_rate_per_hour !== null && s.drain_rate_per_hour >= 4
                      ? "var(--heat-high)"
                      : s.drain_rate_per_hour !== null &&
                          s.drain_rate_per_hour >= 2
                        ? "var(--heat-warn)"
                        : "transparent";

                  return (
                    <tr
                      key={s.id}
                      onClick={() => {
                        setSelectedId(s.id);
                        setInspectorTab("session");
                      }}
                      className="cursor-pointer border-b transition-colors hover:bg-[var(--bg-row-hover)]"
                      style={{
                        borderColor: "var(--border-subtle)",
                        backgroundColor: isSelected
                          ? "var(--bg-row-selected)"
                          : "transparent",
                      }}
                    >
                      <td className="tnum relative py-2 pl-4 pr-2 font-medium text-[var(--text-primary)]">
                        {isSelected && (
                          <span
                            className="absolute top-1 bottom-1 left-0 w-[3px] rounded-r"
                            style={{ backgroundColor: "var(--accent)" }}
                          />
                        )}
                        <span className="inline-flex items-center gap-2">
                          <span
                            className="h-1.5 w-1.5 shrink-0 rounded-full"
                            style={{
                              backgroundColor: s.is_abnormal
                                ? "var(--sem-rose)"
                                : "var(--sem-green)",
                            }}
                          />
                          {formatShortTime(s.start_time)}
                        </span>
                      </td>

                      <td className="tnum px-2 py-2 text-right text-[var(--text-secondary)]">
                        {formatDuration(s.duration_secs)}
                      </td>

                      <td
                        className="tnum px-2 py-2 text-right font-medium text-[var(--text-primary)]"
                        style={{ backgroundColor: drainBg }}
                      >
                        {s.drain_rate_per_hour !== null
                          ? `${s.drain_rate_per_hour.toFixed(2)}%/h`
                          : "--"}
                      </td>

                      <td
                        className="max-w-[220px] truncate px-3 py-2 text-[var(--text-primary)]"
                        title={s.wake_source_friendly || s.wake_source}
                      >
                        {s.wake_source_friendly || s.wake_source || "未知"}
                      </td>

                      <td className="tnum py-2 pl-2 pr-4 text-right text-[var(--text-secondary)]">
                        {s.drips_percent !== null
                          ? `${s.drips_percent.toFixed(0)}%`
                          : formatMs(s.wake_duration_ms)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* 右侧 360px 检查器（会话详情 / 元凶 / 唤醒外设 / 睡眠医生） */}
        <aside
          className="flex min-h-0 w-full shrink-0 flex-col border-t lg:w-[360px] lg:border-t-0 lg:border-l"
          style={{ borderColor: "var(--border-hairline)" }}
        >
          <div
            className="flex shrink-0 items-center justify-between border-b px-2.5 py-2"
            style={{ borderColor: "var(--border-hairline)" }}
          >
            <div className="slumber-segmented w-full justify-between">
              <button
                type="button"
                data-active={inspectorTab === "session"}
                onClick={() => setInspectorTab("session")}
                className="slumber-segmented-item flex-1 whitespace-nowrap !px-1.5"
              >
                会话详情
              </button>
              <button
                type="button"
                data-active={inspectorTab === "offenders"}
                onClick={() => setInspectorTab("offenders")}
                className="slumber-segmented-item flex-1 whitespace-nowrap !px-1.5"
              >
                元凶
              </button>
              <button
                type="button"
                data-active={inspectorTab === "devices"}
                onClick={() => setInspectorTab("devices")}
                className="slumber-segmented-item flex-1 whitespace-nowrap !px-1.5"
              >
                唤醒外设
              </button>
              <button
                type="button"
                data-active={inspectorTab === "doctor"}
                onClick={() => setInspectorTab("doctor")}
                className="slumber-segmented-item flex-1 whitespace-nowrap !px-1.5"
              >
                睡眠医生
              </button>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-4 text-[13px]">
            {/* Tab 1: 会话详情 */}
            {inspectorTab === "session" && (
              <>
                {selectedSession ? (
                  <div className="space-y-4">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="section-title">
                          {selectedSession.mode.toUpperCase()} 会话
                        </span>
                        <span
                          className="text-[12.5px] font-semibold"
                          style={{
                            color: selectedSession.is_abnormal
                              ? "var(--sem-rose)"
                              : "var(--sem-green)",
                          }}
                        >
                          {selectedSession.is_abnormal ? "异常" : "正常"}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[var(--text-muted)]">入睡</span>
                        <span className="tnum font-medium text-[var(--text-primary)]">
                          {formatFullTime(selectedSession.start_time)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[var(--text-muted)]">唤醒</span>
                        <span className="tnum font-medium text-[var(--text-primary)]">
                          {formatFullTime(selectedSession.end_time)}
                        </span>
                      </div>
                      <div className="flex justify-between gap-3">
                        <span className="shrink-0 text-[var(--text-muted)]">
                          入睡原因
                        </span>
                        <span className="text-right font-medium">
                          {selectedSession.sleep_reason || "--"}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[var(--text-muted)]">电量变化</span>
                        <span
                          className="tnum font-medium"
                          style={{
                            color:
                              selectedSession.energy_drain_mwh !== null &&
                              selectedSession.energy_drain_mwh < 0
                                ? "var(--sem-green)"
                                : selectedSession.energy_drain_mwh !== null &&
                                    selectedSession.energy_drain_mwh > 0
                                  ? "var(--sem-amber)"
                                  : "var(--text-primary)",
                          }}
                        >
                          {selectedSession.energy_drain_mwh === null
                            ? "--"
                            : selectedSession.energy_drain_mwh > 0
                              ? `耗电 ${selectedSession.energy_drain_mwh.toLocaleString()} mWh`
                              : selectedSession.energy_drain_mwh < 0
                                ? `充电 +${Math.abs(selectedSession.energy_drain_mwh).toLocaleString()} mWh`
                                : "0 mWh"}
                        </span>
                      </div>
                    </div>

                    {/* S3 唤醒耗时拆解 */}
                    {(selectedSession.bios_init_ms !== null ||
                      selectedSession.driver_init_ms !== null ||
                      selectedSession.wake_duration_ms !== null) && (
                      <div
                        className="space-y-2 border-t pt-3.5"
                        style={{ borderColor: "var(--border-hairline)" }}
                      >
                        <div className="text-[12.5px] font-semibold text-[var(--text-secondary)]">
                          唤醒耗时拆解
                        </div>
                        <div className="flex justify-between">
                          <span className="text-[var(--text-muted)]">
                            BIOS 初始化
                          </span>
                          <span className="tnum font-medium">
                            {formatMs(selectedSession.bios_init_ms)}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-[var(--text-muted)]">
                            驱动恢复
                          </span>
                          <span className="tnum font-medium">
                            {formatMs(selectedSession.driver_init_ms)}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-[var(--text-muted)]">
                            总唤醒耗时
                          </span>
                          <span className="tnum font-semibold">
                            {formatMs(selectedSession.wake_duration_ms)}
                          </span>
                        </div>
                      </div>
                    )}

                    {/* S0ix DRIPS 深度待机比例条 */}
                    {selectedSession.drips_percent !== null && (
                      <div
                        className="space-y-2 border-t pt-3.5"
                        style={{ borderColor: "var(--border-hairline)" }}
                      >
                        <div className="flex justify-between text-[12.5px]">
                          <span className="font-medium text-[var(--text-secondary)]">
                            DRIPS 深度待机占比
                          </span>
                          <span className="tnum font-semibold">
                            {selectedSession.drips_percent.toFixed(1)}%
                          </span>
                        </div>
                        <div
                          className="h-1.5 w-full overflow-hidden rounded-full"
                          style={{ backgroundColor: "var(--bg-control)" }}
                        >
                          <div
                            className="h-full"
                            style={{
                              width: `${Math.min(100, Math.max(0, selectedSession.drips_percent))}%`,
                              backgroundColor:
                                selectedSession.drips_percent >= 80
                                  ? "var(--sem-green)"
                                  : "var(--sem-amber)",
                            }}
                          />
                        </div>
                      </div>
                    )}

                    {/* 唤醒源解读与建议 */}
                    <div
                      className="space-y-1.5 border-t pt-3.5"
                      style={{ borderColor: "var(--border-hairline)" }}
                    >
                      <div className="text-[12.5px] font-semibold text-[var(--text-secondary)]">
                        唤醒来源与排查建议
                      </div>
                      <div className="font-semibold text-[var(--text-primary)]">
                        {selectedSession.wake_source_friendly ||
                          selectedSession.wake_source}
                      </div>
                      {selectedSession.wake_source && (
                        <div className="font-code break-all text-[12px] text-[var(--text-muted)]">
                          {selectedSession.wake_source}
                        </div>
                      )}
                      {selectedSession.wake_advice && (
                        <p className="text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
                          {selectedSession.wake_advice}
                        </p>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="py-10 text-center text-[var(--text-muted)]">
                    点击左侧任意睡眠会话查看详情
                  </div>
                )}
              </>
            )}

            {/* Tab 2: 元凶排行 */}
            {inspectorTab === "offenders" && (
              <div className="space-y-3.5">
                {(data?.top_offenders ?? []).length === 0 ? (
                  <div className="py-10 text-center text-[var(--text-muted)]">
                    近期未发现高频异常唤醒或耗电元凶
                  </div>
                ) : (
                  data?.top_offenders.map((off, idx) => (
                    <div
                      key={`${off.name}-${idx}`}
                      className="border-b pb-3 last:border-b-0"
                      style={{ borderColor: "var(--border-subtle)" }}
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="font-semibold text-[var(--text-primary)]">
                          {off.friendly_name || off.name}
                        </span>
                        <span className="tnum shrink-0 text-[12px] font-medium text-[var(--text-secondary)]">
                          {off.active_percent !== null
                            ? `${off.active_percent.toFixed(1)}%`
                            : `${off.hit_count} 次`}
                        </span>
                      </div>
                      <div className="font-code mt-0.5 truncate text-[12px] text-[var(--text-muted)]">
                        {off.name}
                      </div>
                      <p className="mt-1.5 text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
                        {off.advice}
                      </p>
                    </div>
                  ))
                )}
              </div>
            )}

            {/* Tab 3: 可配置唤醒外设（就地开关治理） */}
            {inspectorTab === "devices" && (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="tnum text-[12px] text-[var(--text-muted)]">
                    已开启唤醒{" "}
                    <span className="font-semibold text-[var(--text-primary)]">
                      {wakeArmedCount}
                    </span>{" "}
                    / 共 {wakeDevices.length} 项
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadWakeDevices()}
                    disabled={wakeLoading}
                    className="slumber-btn !h-6 !px-2 !text-[12px]"
                  >
                    <RefreshCw
                      className={`h-3 w-3 ${wakeLoading ? "animate-spin" : ""}`}
                    />
                    刷新
                  </button>
                </div>

                {!isElevated && (
                  <div
                    className="flex items-center justify-between gap-2 rounded-[5px] border px-2.5 py-2 text-[12px]"
                    style={{
                      backgroundColor: "var(--bg-surface)",
                      borderColor: "var(--border-hairline)",
                      borderLeftWidth: "3px",
                      borderLeftColor: "var(--sem-amber)",
                    }}
                  >
                    <span className="inline-flex min-w-0 items-center gap-1.5 text-[var(--text-secondary)]">
                      <ShieldAlert
                        className="h-3.5 w-3.5 shrink-0"
                        style={{ color: "var(--sem-amber)" }}
                      />
                      <span className="truncate">切换唤醒权限需管理员权限</span>
                    </span>
                    <button
                      type="button"
                      onClick={onRestartAdmin}
                      className="slumber-btn slumber-btn-accent !h-6 shrink-0 !px-2 !text-[12px]"
                    >
                      提权
                    </button>
                  </div>
                )}

                {wakeFeedback && (
                  <div
                    className="flex items-start gap-1.5 rounded-[5px] px-2.5 py-1.5 text-[12px]"
                    style={{
                      backgroundColor:
                        wakeFeedback.type === "ok"
                          ? "var(--sem-green-bg)"
                          : "var(--sem-rose-bg)",
                      color:
                        wakeFeedback.type === "ok"
                          ? "var(--sem-green)"
                          : "var(--sem-rose)",
                    }}
                  >
                    {wakeFeedback.type === "ok" && (
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    )}
                    <span className="break-words">{wakeFeedback.text}</span>
                  </div>
                )}

                {wakeError && (
                  <div
                    className="text-[12px]"
                    style={{ color: "var(--sem-rose)" }}
                  >
                    加载外设列表失败：{wakeError}
                  </div>
                )}

                {wakeLoading && wakeDevices.length === 0 ? (
                  <div className="flex items-center justify-center gap-2 py-8 text-[12.5px] text-[var(--text-muted)]">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    正在读取可唤醒硬件设备...
                  </div>
                ) : wakeDevices.length === 0 ? (
                  <div className="py-6 text-center text-[var(--text-muted)]">
                    未检测到支持配置唤醒权限的外设
                  </div>
                ) : (
                  <div className="divide-y divide-[var(--border-subtle)]">
                    {wakeDevices.map((dev) => {
                      const isToggling = togglingDevice === dev.name;
                      return (
                        <div
                          key={dev.name}
                          className="py-3 first:pt-1 last:pb-1"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span
                                  className="h-1.5 w-1.5 shrink-0 rounded-full"
                                  style={{
                                    backgroundColor: dev.wake_enabled
                                      ? "var(--sem-amber)"
                                      : "var(--text-muted)",
                                  }}
                                />
                                <span className="truncate font-semibold text-[var(--text-primary)]">
                                  {dev.friendly_name || dev.name}
                                </span>
                              </div>
                              <div className="font-code mt-0.5 break-all text-[12px] text-[var(--text-muted)]">
                                {dev.name}
                              </div>
                            </div>
                            <FluentToggle
                              checked={dev.wake_enabled}
                              disabled={!isElevated}
                              loading={isToggling}
                              isDark={isDark}
                              onChange={() => void handleToggleWakeDevice(dev)}
                              ariaLabel={`切换 ${dev.friendly_name || dev.name} 唤醒权限`}
                            />
                          </div>
                          {dev.advice && (
                            <p className="mt-1.5 text-[12px] leading-relaxed text-[var(--text-secondary)]">
                              {dev.advice}
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {(data?.wake_timers ?? []).length > 0 && (
                  <div
                    className="border-t pt-3.5"
                    style={{ borderColor: "var(--border-hairline)" }}
                  >
                    <div className="mb-2 text-[12.5px] font-semibold text-[var(--text-secondary)]">
                      活跃唤醒定时器 ({data?.wake_timers.length})
                    </div>
                    <div className="font-code space-y-1.5 text-[12px] text-[var(--text-secondary)]">
                      {data?.wake_timers.map((t, i) => (
                        <div key={i} className="break-all">
                          {t}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Tab 4: 睡眠医生（4 项治本策略 + 一键防背包发烫方案 + 一键回滚） */}
            {inspectorTab === "doctor" && (
              <div className="space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="section-title">睡眠策略体检</span>
                  <button
                    type="button"
                    onClick={() => void loadSleepDoctor()}
                    disabled={doctorLoading || doctorBusy !== null}
                    className="slumber-btn !h-6 !px-2 !text-[12px]"
                  >
                    <RefreshCw
                      className={`h-3 w-3 ${doctorLoading ? "animate-spin" : ""}`}
                    />
                    刷新
                  </button>
                </div>

                {!isElevated && (
                  <div
                    className="flex items-center justify-between gap-2 rounded-[5px] border px-2.5 py-2 text-[12px]"
                    style={{
                      backgroundColor: "var(--bg-surface)",
                      borderColor: "var(--border-hairline)",
                      borderLeftWidth: "3px",
                      borderLeftColor: "var(--sem-amber)",
                    }}
                  >
                    <span className="inline-flex min-w-0 items-center gap-1.5 text-[var(--text-secondary)]">
                      <ShieldAlert
                        className="h-3.5 w-3.5 shrink-0"
                        style={{ color: "var(--sem-amber)" }}
                      />
                      <span className="truncate">修改睡眠策略需管理员权限</span>
                    </span>
                    <button
                      type="button"
                      onClick={onRestartAdmin}
                      className="slumber-btn slumber-btn-accent !h-6 shrink-0 !px-2 !text-[12px]"
                    >
                      提权
                    </button>
                  </div>
                )}

                {/* 一键治本行动区 */}
                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() => void handleApplyPreset()}
                    disabled={!isElevated || doctorBusy !== null}
                    className="slumber-btn slumber-btn-accent w-full"
                  >
                    {doctorBusy === "preset" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" />
                    )}
                    一键应用防背包发烫方案
                  </button>

                  {doctorStatus?.has_backup && (
                    <button
                      type="button"
                      onClick={() => void handleRestoreBackup()}
                      disabled={!isElevated || doctorBusy !== null}
                      className="slumber-btn w-full"
                    >
                      {doctorBusy === "restore" ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Undo2 className="h-3.5 w-3.5" />
                      )}
                      恢复修改前默认设置
                    </button>
                  )}

                  <p className="text-[12px] leading-relaxed text-[var(--text-muted)]">
                    方案：电池模式禁用待机联网与唤醒定时器，支持休眠时设为 30 分钟转休眠；首次写入前自动备份原始配置。
                  </p>
                </div>

                {doctorFeedback && (
                  <div
                    className="flex items-start gap-1.5 rounded-[5px] px-2.5 py-1.5 text-[12px]"
                    style={{
                      backgroundColor:
                        doctorFeedback.type === "ok"
                          ? "var(--sem-green-bg)"
                          : "var(--sem-rose-bg)",
                      color:
                        doctorFeedback.type === "ok"
                          ? "var(--sem-green)"
                          : "var(--sem-rose)",
                    }}
                  >
                    {doctorFeedback.type === "ok" && (
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    )}
                    <span className="break-words">{doctorFeedback.text}</span>
                  </div>
                )}

                {doctorError && (
                  <div
                    className="text-[12px]"
                    style={{ color: "var(--sem-rose)" }}
                  >
                    读取睡眠策略失败：{doctorError}
                  </div>
                )}

                {doctorLoading && !doctorStatus ? (
                  <div className="flex items-center justify-center gap-2 py-8 text-[12.5px] text-[var(--text-muted)]">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    正在读取当前系统电源策略...
                  </div>
                ) : doctorStatus ? (
                  <div
                    className="divide-y divide-[var(--border-subtle)] border-t"
                    style={{ borderColor: "var(--border-hairline)" }}
                  >
                    {/* 1. 待机网络连接性 */}
                    <div className="space-y-2 py-3">
                      <div>
                        <div className="font-semibold text-[var(--text-primary)]">
                          待机网络连接性
                        </div>
                        <div className="text-[12px] text-[var(--text-muted)]">
                          现代待机下保持联网易引发后台下载与背包发烫
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <label className="space-y-1">
                          <span className="block text-[12px] text-[var(--text-muted)]">
                            插电 (AC)
                          </span>
                          <select
                            value={doctorStatus.standby_network_ac ?? ""}
                            disabled={
                              !isElevated ||
                              doctorBusy !== null ||
                              doctorStatus.standby_network_ac === null
                            }
                            onChange={(e) =>
                              void handlePolicyChange(
                                "standby_network",
                                "ac",
                                e.target.value,
                              )
                            }
                            className="h-7 w-full rounded-[5px] border px-2 text-[12px] disabled:opacity-55"
                            style={selectStyle}
                          >
                            {doctorStatus.standby_network_ac === null && (
                              <option value="">不支持</option>
                            )}
                            {buildDynamicOptions(
                              STANDBY_NETWORK_OPTIONS,
                              doctorStatus.standby_network_ac,
                              "enum",
                            ).map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="space-y-1">
                          <span className="block text-[12px] text-[var(--text-muted)]">
                            电池 (DC)
                          </span>
                          <select
                            value={doctorStatus.standby_network_dc ?? ""}
                            disabled={
                              !isElevated ||
                              doctorBusy !== null ||
                              doctorStatus.standby_network_dc === null
                            }
                            onChange={(e) =>
                              void handlePolicyChange(
                                "standby_network",
                                "dc",
                                e.target.value,
                              )
                            }
                            className="h-7 w-full rounded-[5px] border px-2 text-[12px] disabled:opacity-55"
                            style={selectStyle}
                          >
                            {doctorStatus.standby_network_dc === null && (
                              <option value="">不支持</option>
                            )}
                            {buildDynamicOptions(
                              STANDBY_NETWORK_OPTIONS,
                              doctorStatus.standby_network_dc,
                              "enum",
                            ).map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                    </div>

                    {/* 2. 睡眠后自动转休眠 */}
                    <div className="space-y-2 py-3">
                      <div>
                        <div className="font-semibold text-[var(--text-primary)]">
                          睡眠后自动转休眠
                        </div>
                        <div className="text-[12px] text-[var(--text-muted)]">
                          超时写入硬盘并彻底断电（S4），消除过夜掉电
                        </div>
                      </div>

                      {!doctorStatus.supports_hibernate && (
                        <div
                          className="flex items-center justify-between gap-2 rounded-[5px] border px-2.5 py-1.5 text-[12px]"
                          style={{
                            backgroundColor: "var(--bg-surface)",
                            borderColor: "var(--border-hairline)",
                          }}
                        >
                          <span className="text-[var(--text-secondary)]">
                            当前未启用休眠
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleEnableHibernate()}
                            disabled={!isElevated || doctorBusy !== null}
                            className="slumber-btn !h-6 shrink-0 !px-2 !text-[12px]"
                            style={{
                              borderColor: "var(--accent-border)",
                              color: "var(--accent)",
                            }}
                          >
                            {doctorBusy === "hibernate_enable" && (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            )}
                            一键开启休眠
                          </button>
                        </div>
                      )}

                      <div className="grid grid-cols-2 gap-2">
                        <label className="space-y-1">
                          <span className="block text-[12px] text-[var(--text-muted)]">
                            插电 (AC)
                          </span>
                          <select
                            value={doctorStatus.hibernate_after_ac_secs ?? ""}
                            disabled={
                              !isElevated ||
                              doctorBusy !== null ||
                              doctorStatus.hibernate_after_ac_secs === null
                            }
                            onChange={(e) =>
                              void handlePolicyChange(
                                "hibernate_after",
                                "ac",
                                e.target.value,
                              )
                            }
                            className="tnum h-7 w-full rounded-[5px] border px-2 text-[12px] disabled:opacity-55"
                            style={selectStyle}
                          >
                            {doctorStatus.hibernate_after_ac_secs === null && (
                              <option value="">不可用</option>
                            )}
                            {buildDynamicOptions(
                              HIBERNATE_AFTER_OPTIONS,
                              doctorStatus.hibernate_after_ac_secs,
                              "secs",
                            ).map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="space-y-1">
                          <span className="block text-[12px] text-[var(--text-muted)]">
                            电池 (DC)
                          </span>
                          <select
                            value={doctorStatus.hibernate_after_dc_secs ?? ""}
                            disabled={
                              !isElevated ||
                              doctorBusy !== null ||
                              doctorStatus.hibernate_after_dc_secs === null
                            }
                            onChange={(e) =>
                              void handlePolicyChange(
                                "hibernate_after",
                                "dc",
                                e.target.value,
                              )
                            }
                            className="tnum h-7 w-full rounded-[5px] border px-2 text-[12px] disabled:opacity-55"
                            style={selectStyle}
                          >
                            {doctorStatus.hibernate_after_dc_secs === null && (
                              <option value="">不可用</option>
                            )}
                            {buildDynamicOptions(
                              HIBERNATE_AFTER_OPTIONS,
                              doctorStatus.hibernate_after_dc_secs,
                              "secs",
                            ).map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                    </div>

                    {/* 3. 允许唤醒定时器 */}
                    <div className="space-y-2 py-3">
                      <div>
                        <div className="font-semibold text-[var(--text-primary)]">
                          允许唤醒定时器
                        </div>
                        <div className="text-[12px] text-[var(--text-muted)]">
                          禁止计划任务与 Windows 更新在半夜自动唤醒
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <label className="space-y-1">
                          <span className="block text-[12px] text-[var(--text-muted)]">
                            插电 (AC)
                          </span>
                          <select
                            value={doctorStatus.wake_timers_ac ?? ""}
                            disabled={
                              !isElevated ||
                              doctorBusy !== null ||
                              doctorStatus.wake_timers_ac === null
                            }
                            onChange={(e) =>
                              void handlePolicyChange(
                                "wake_timers",
                                "ac",
                                e.target.value,
                              )
                            }
                            className="h-7 w-full rounded-[5px] border px-2 text-[12px] disabled:opacity-55"
                            style={selectStyle}
                          >
                            {doctorStatus.wake_timers_ac === null && (
                              <option value="">不可用</option>
                            )}
                            {buildDynamicOptions(
                              WAKE_TIMERS_OPTIONS,
                              doctorStatus.wake_timers_ac,
                              "enum",
                            ).map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="space-y-1">
                          <span className="block text-[12px] text-[var(--text-muted)]">
                            电池 (DC)
                          </span>
                          <select
                            value={doctorStatus.wake_timers_dc ?? ""}
                            disabled={
                              !isElevated ||
                              doctorBusy !== null ||
                              doctorStatus.wake_timers_dc === null
                            }
                            onChange={(e) =>
                              void handlePolicyChange(
                                "wake_timers",
                                "dc",
                                e.target.value,
                              )
                            }
                            className="h-7 w-full rounded-[5px] border px-2 text-[12px] disabled:opacity-55"
                            style={selectStyle}
                          >
                            {doctorStatus.wake_timers_dc === null && (
                              <option value="">不可用</option>
                            )}
                            {buildDynamicOptions(
                              WAKE_TIMERS_OPTIONS,
                              doctorStatus.wake_timers_dc,
                              "enum",
                            ).map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                    </div>

                    {/* 4. 合盖动作 */}
                    <div className="space-y-2 py-3">
                      <div>
                        <div className="font-semibold text-[var(--text-primary)]">
                          合盖动作
                        </div>
                        <div className="text-[12px] text-[var(--text-muted)]">
                          合上笔记本盖子时系统执行的电源动作
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <label className="space-y-1">
                          <span className="block text-[12px] text-[var(--text-muted)]">
                            插电 (AC)
                          </span>
                          <select
                            value={doctorStatus.lid_action_ac ?? ""}
                            disabled={
                              !isElevated ||
                              doctorBusy !== null ||
                              doctorStatus.lid_action_ac === null
                            }
                            onChange={(e) =>
                              void handlePolicyChange(
                                "lid_action",
                                "ac",
                                e.target.value,
                              )
                            }
                            className="h-7 w-full rounded-[5px] border px-2 text-[12px] disabled:opacity-55"
                            style={selectStyle}
                          >
                            {doctorStatus.lid_action_ac === null && (
                              <option value="">不可用</option>
                            )}
                            {buildDynamicOptions(
                              LID_ACTION_OPTIONS,
                              doctorStatus.lid_action_ac,
                              "enum",
                            ).map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="space-y-1">
                          <span className="block text-[12px] text-[var(--text-muted)]">
                            电池 (DC)
                          </span>
                          <select
                            value={doctorStatus.lid_action_dc ?? ""}
                            disabled={
                              !isElevated ||
                              doctorBusy !== null ||
                              doctorStatus.lid_action_dc === null
                            }
                            onChange={(e) =>
                              void handlePolicyChange(
                                "lid_action",
                                "dc",
                                e.target.value,
                              )
                            }
                            className="h-7 w-full rounded-[5px] border px-2 text-[12px] disabled:opacity-55"
                            style={selectStyle}
                          >
                            {doctorStatus.lid_action_dc === null && (
                              <option value="">不可用</option>
                            )}
                            {buildDynamicOptions(
                              LID_ACTION_OPTIONS,
                              doctorStatus.lid_action_dc,
                              "enum",
                            ).map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                    </div>
                  </div>
                ) : null}
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
