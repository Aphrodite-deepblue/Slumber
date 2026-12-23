import { useCallback, useEffect, useMemo, useState } from "react";
import type * as echarts from "echarts";
import { ChevronRight, Coffee, Loader2, Monitor } from "lucide-react";
import EChartBox from "../components/EChartBox";
import {
  getLiveBattery,
  getPowerRequests,
  getSleepDiagnostics,
  setDisplayRefreshRate,
  setKeepAwake,
} from "../services/api";
import type {
  DisplayRefreshState,
  KeepAwakeStatus,
  LiveBatterySnapshot,
  NavTab,
  PowerRequestsData,
  SleepDiagnosticsData,
  SystemContext,
} from "../types/slumber";

export type { NavTab };

export interface OverviewPageProps {
  isActive: boolean;
  theme: "dark" | "light";
  systemContext: SystemContext | null;
  onNavigate: (tab: NavTab) => void;
  onRestartAdmin: () => void;
  displayState?: DisplayRefreshState | null;
  keepAwakeStatus?: KeepAwakeStatus | null;
  onRefreshRateChange?: (state: DisplayRefreshState) => void;
  onKeepAwakeChange?: (status: KeepAwakeStatus) => void;
}

interface PowerPoint {
  time: string;
  watts: number;
  percent: number;
  state: string;
}

const MAX_POINTS = 60;

function formatTimeLabel(ms: number): string {
  const d = new Date(ms || Date.now());
  return d.toLocaleTimeString("zh-CN", {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function formatDuration(secs: number): string {
  if (!Number.isFinite(secs) || secs <= 0) return "0 分钟";
  const hours = Math.floor(secs / 3600);
  const mins = Math.floor((secs % 3600) / 60);
  if (hours > 0) return `${hours} 小时 ${mins} 分钟`;
  return `${Math.max(1, mins)} 分钟`;
}

function formatMinutes(minutes: number | null): string {
  if (minutes === null || minutes <= 0 || minutes > 60 * 72) return "--";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} 分钟`;
  return `${h} 小时 ${m} 分钟`;
}

function formatShortTimestamp(raw: string): string {
  if (!raw) return "--";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw.replace("T", " ").slice(5, 16);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  return `${mm}-${dd} ${hh}:${mi}`;
}

function formatSleepModeLabel(mode?: string): string {
  const normalized = (mode ?? "").toLowerCase();
  if (normalized.includes("s0") || normalized.includes("modern")) {
    return "Modern Standby (S0ix)";
  }
  if (normalized.includes("s3")) {
    return "传统待机 (S3)";
  }
  return mode || "检测中";
}

function getBatteryStateText(snapshot: LiveBatterySnapshot | null): {
  label: string;
  dotColor: string;
} {
  if (!snapshot || !snapshot.has_battery || snapshot.state === "no_battery") {
    return { label: "交流电源直供", dotColor: "var(--accent)" };
  }
  if (snapshot.state === "charging") {
    return { label: "充电中", dotColor: "var(--sem-green)" };
  }
  if (snapshot.state === "discharging") {
    return { label: "电池放电", dotColor: "var(--sem-amber)" };
  }
  return { label: "已接通电源", dotColor: "var(--accent)" };
}

export default function OverviewPage({
  isActive,
  theme,
  systemContext,
  onNavigate,
  onRestartAdmin,
  displayState,
  keepAwakeStatus,
  onRefreshRateChange,
  onKeepAwakeChange,
}: OverviewPageProps) {
  const [battery, setBattery] = useState<LiveBatterySnapshot | null>(null);
  const [batteryError, setBatteryError] = useState<string | null>(null);
  const [powerHistory, setPowerHistory] = useState<PowerPoint[]>([]);

  const [sleepData, setSleepData] = useState<SleepDiagnosticsData | null>(null);
  const [sleepLoading, setSleepLoading] = useState(true);

  const [requestsData, setRequestsData] = useState<PowerRequestsData | null>(
    null,
  );
  const [requestsLoading, setRequestsLoading] = useState(true);

  const [quickHzBusy, setQuickHzBusy] = useState(false);
  const [quickAwakeBusy, setQuickAwakeBusy] = useState(false);
  const [quickError, setQuickError] = useState<string | null>(null);

  // 每 2 秒链式轮询实时电池与功耗（仅可见时运行）
  useEffect(() => {
    if (!isActive) return;

    let cancelled = false;
    let timerId: number | null = null;

    const poll = async () => {
      try {
        const snap = await getLiveBattery();
        if (cancelled) return;
        setBattery(snap);
        setBatteryError(null);
        setPowerHistory((prev) => {
          const next: PowerPoint = {
            time: formatTimeLabel(snap.timestamp_ms),
            watts: Number(snap.power_watts.toFixed(2)),
            percent: snap.percent,
            state: snap.state,
          };
          const merged = [...prev, next];
          return merged.length > MAX_POINTS
            ? merged.slice(merged.length - MAX_POINTS)
            : merged;
        });
      } catch (err) {
        if (!cancelled) {
          setBatteryError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!cancelled) {
          timerId = window.setTimeout(poll, 2000);
        }
      }
    };

    void poll();
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [isActive]);

  // 初次加载睡眠速报 & 防息屏速览
  useEffect(() => {
    let active = true;

    getSleepDiagnostics()
      .then((res) => {
        if (active) setSleepData(res);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setSleepLoading(false);
      });

    getPowerRequests()
      .then((res) => {
        if (active) setRequestsData(res);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setRequestsLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const stateMeta = getBatteryStateText(battery);

  const powerStats = useMemo(() => {
    if (powerHistory.length === 0) return { avg: 0, peak: 0 };
    const vals = powerHistory.map((p) => p.watts);
    const sum = vals.reduce((acc, v) => acc + v, 0);
    const peak = vals.reduce(
      (max, v) => (Math.abs(v) > Math.abs(max) ? v : max),
      0,
    );
    return { avg: sum / vals.length, peak };
  }, [powerHistory]);

  const chartOption = useMemo<echarts.EChartsOption>(() => {
    const isDark = theme === "dark";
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

    const latestWatts =
      powerHistory.length > 0 ? powerHistory[powerHistory.length - 1].watts : 0;
    const strokeColor =
      latestWatts > 0.05
        ? isDark
          ? "#3fd293"
          : "#0d855b"
        : latestWatts < -0.05
          ? isDark
            ? "#ebb043"
            : "#b06d00"
          : isDark
            ? "#4cc2ff"
            : "#0067c0";

    const fillTop =
      latestWatts > 0.05
        ? "rgba(63, 210, 147, 0.15)"
        : latestWatts < -0.05
          ? "rgba(235, 176, 67, 0.15)"
          : "rgba(76, 194, 255, 0.14)";

    const maxAbs = powerHistory.reduce(
      (m, p) => Math.max(m, Math.abs(p.watts)),
      0,
    );
    const hasActivePower = maxAbs >= 0.5;
    const yAxisConfig: echarts.YAXisComponentOption = hasActivePower
      ? {
          type: "value",
          scale: false,
          splitNumber: 4,
          axisLine: { show: false },
          axisTick: { show: false },
          splitLine: { lineStyle: { color: gridColor, width: 1 } },
          axisLabel: {
            color: axisColor,
            fontSize: 11.5,
            fontFamily: uiFont,
            formatter: "{value} W",
          },
        }
      : {
          type: "value",
          min: -10,
          max: 10,
          interval: 5,
          axisLine: { show: false },
          axisTick: { show: false },
          splitLine: { lineStyle: { color: gridColor, width: 1 } },
          axisLabel: {
            color: axisColor,
            fontSize: 11.5,
            fontFamily: uiFont,
            formatter: (v: number) => `${v > 0 ? "+" : ""}${v} W`,
          },
        };

    return {
      animationDuration: 220,
      grid: { top: 16, right: 28, bottom: 26, left: 54 },
      tooltip: {
        trigger: "axis",
        backgroundColor: tooltipBg,
        borderColor: tooltipBorder,
        borderWidth: 1,
        textStyle: { color: tooltipText, fontSize: 12.5, fontFamily: uiFont },
        formatter: (params: unknown) => {
          const list = Array.isArray(params) ? params : [params];
          const first = list[0] as {
            dataIndex?: number;
            axisValue?: string;
            value?: number;
          };
          if (!first) return "";
          const pt = powerHistory[first.dataIndex ?? 0];
          const w = typeof first.value === "number" ? first.value : 0;
          const sign = w > 0 ? "+" : "";
          const tag = w > 0.05 ? "充电" : w < -0.05 ? "放电" : "待机";
          return `
            <div style="font-family:${uiFont};font-variant-numeric:tabular-nums;font-size:12.5px;line-height:1.6;">
              <div style="color:${axisColor};font-size:12px;margin-bottom:2px;">${first.axisValue ?? ""}</div>
              <div>功率 <b>${sign}${w.toFixed(2)} W</b> · ${tag}</div>
              ${pt ? `<div>电量 <b>${pt.percent}%</b></div>` : ""}
            </div>
          `;
        },
      },
      xAxis: {
        type: "category",
        boundaryGap: false,
        data: powerHistory.map((p) => p.time),
        axisLine: { show: false },
        axisTick: { show: false },
        splitLine: { show: true, lineStyle: { color: gridColor, width: 1 } },
        axisLabel: {
          color: axisColor,
          fontSize: 11.5,
          fontFamily: uiFont,
          margin: 9,
          hideOverlap: true,
        },
      },
      yAxis: yAxisConfig,
      series: [
        {
          name: "实时功率",
          type: "line",
          smooth: 0.15,
          showSymbol: false,
          symbolSize: 5,
          data: powerHistory.map((p) => p.watts),
          lineStyle: { width: 1.6, color: strokeColor },
          itemStyle: { color: strokeColor },
          areaStyle: {
            color: {
              type: "linear",
              x: 0,
              y: 0,
              x2: 0,
              y2: 1,
              colorStops: [
                { offset: 0, color: fillTop },
                { offset: 1, color: "rgba(0, 0, 0, 0)" },
              ],
            },
          },
          markLine: {
            silent: true,
            symbol: "none",
            lineStyle: {
              color: isDark
                ? "rgba(255, 255, 255, 0.18)"
                : "rgba(0, 0, 0, 0.18)",
              type: "dashed",
              width: 1,
            },
            label: { show: false },
            data: [{ yAxis: 0 }],
          },
        },
      ],
    };
  }, [powerHistory, theme]);

  const latestSession = sleepData?.sessions?.[0] ?? null;
  const activeLockCount = requestsData?.items?.length ?? 0;
  const displayLockCount =
    requestsData?.items?.filter((i) => i.category.toUpperCase() === "DISPLAY")
      .length ?? 0;
  const systemLockCount =
    requestsData?.items?.filter((i) => i.category.toUpperCase() === "SYSTEM")
      .length ?? 0;

  const formattedWatts = battery
    ? `${battery.power_watts > 0.05 ? "+" : ""}${battery.power_watts.toFixed(1)}`
    : "--";

  const wattsColor = !battery
    ? "var(--text-primary)"
    : battery.power_watts > 0.05
      ? "var(--sem-green)"
      : battery.power_watts < -0.05
        ? "var(--sem-amber)"
        : "var(--text-primary)";

  const etaText =
    battery?.state === "discharging"
      ? `剩余 ${formatMinutes(battery.estimated_minutes)}`
      : battery?.state === "charging"
        ? battery.estimated_minutes
          ? `约 ${formatMinutes(battery.estimated_minutes)} 充满`
          : "充电中"
        : "外部交流供电";

  const quickRatePair = useMemo(() => {
    const supported = displayState?.supported_hz ?? [];
    if (supported.length === 0) return null;
    const low =
      supported.find((hz) => hz === 60) ??
      supported.find((hz) => hz >= 59 && hz <= 61) ??
      supported[0];
    const high = supported[supported.length - 1];
    return { low, high, canToggle: low !== high };
  }, [displayState?.supported_hz]);

  const handleQuickHzSwitch = useCallback(
    async (targetHz: number) => {
      if (quickHzBusy || displayState?.current_hz === targetHz) return;
      setQuickHzBusy(true);
      setQuickError(null);
      try {
        const next = await setDisplayRefreshRate(targetHz);
        onRefreshRateChange?.(next);
      } catch (err) {
        setQuickError(err instanceof Error ? err.message : String(err));
      } finally {
        setQuickHzBusy(false);
      }
    },
    [displayState?.current_hz, onRefreshRateChange, quickHzBusy],
  );

  const handleQuickKeepAwakeToggle = useCallback(async () => {
    if (quickAwakeBusy) return;
    setQuickAwakeBusy(true);
    setQuickError(null);
    try {
      const isCurrentlyActive = Boolean(keepAwakeStatus?.active);
      const next = await setKeepAwake(
        isCurrentlyActive
          ? {
              mode: "off",
              duration_mins: null,
              target_process: null,
              keep_display_on: false,
              stop_on_battery: true,
            }
          : {
              mode: "timed",
              duration_mins: 30,
              target_process: null,
              keep_display_on: true,
              stop_on_battery: true,
            },
      );
      onKeepAwakeChange?.(next);
    } catch (err) {
      setQuickError(err instanceof Error ? err.message : String(err));
    } finally {
      setQuickAwakeBusy(false);
    }
  }, [keepAwakeStatus?.active, onKeepAwakeChange, quickAwakeBusy]);

  const keepAwakeBrief = useMemo(() => {
    if (!keepAwakeStatus?.active) return "未开启";
    if (
      keepAwakeStatus.remaining_secs !== null &&
      keepAwakeStatus.remaining_secs > 0
    ) {
      const mins = Math.ceil(keepAwakeStatus.remaining_secs / 60);
      return `常亮 · 剩 ${mins} 分钟`;
    }
    if (keepAwakeStatus.mode === "process" && keepAwakeStatus.target_process) {
      return `跟踪 ${keepAwakeStatus.target_process}`;
    }
    return "无限期常亮";
  }, [keepAwakeStatus]);

  return (
    <div className="flex min-h-full flex-col">
      {batteryError && (
        <div
          className="border-b px-4 py-2 text-[12px]"
          style={{
            borderColor: "var(--border-hairline)",
            backgroundColor: "var(--sem-rose-bg)",
            color: "var(--sem-rose)",
          }}
        >
          实时电池数据采集异常：{batteryError}
        </div>
      )}

      {/* 顶部一体化水平 KPI 遥测带（Fluent 2 Display Typography） */}
      <section
        className="grid shrink-0 grid-cols-2 border-b lg:grid-cols-4"
        style={{ borderColor: "var(--border-hairline)" }}
      >
        {/* 1. 电量 */}
        <div
          className="relative flex flex-col justify-between px-4 py-3.5"
          style={{ borderRight: "1px solid var(--border-hairline)" }}
        >
          <div className="flex items-center justify-between text-[12px]">
            <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text-secondary)]">
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: stateMeta.dotColor }}
              />
              电池电量
            </span>
            <span className="text-[var(--text-muted)]">{stateMeta.label}</span>
          </div>
          <div className="mt-1.5 flex items-baseline gap-1">
            <span className="kpi-value text-[var(--text-primary)]">
              {battery?.has_battery ? battery.percent : "AC"}
            </span>
            {battery?.has_battery && (
              <span className="text-[13px] font-medium text-[var(--text-secondary)]">
                %
              </span>
            )}
          </div>
          <div className="mt-2.5 flex items-center justify-between gap-2 text-[12px] text-[var(--text-muted)]">
            <span className="tnum">
              {battery?.has_battery
                ? `${(battery.remaining_mwh / 1000).toFixed(1)} / ${(battery.full_charge_mwh / 1000).toFixed(1)} Wh`
                : "未检测到电池"}
            </span>
            <span className="truncate">{etaText}</span>
          </div>
          <div
            className="absolute right-0 bottom-0 left-0 h-[2px]"
            style={{ backgroundColor: "var(--border-subtle)" }}
          >
            <div
              className="h-full transition-all duration-500"
              style={{
                width: `${battery?.has_battery ? Math.min(100, Math.max(0, battery.percent)) : 100}%`,
                backgroundColor: stateMeta.dotColor,
              }}
            />
          </div>
        </div>

        {/* 2. 实时功率 */}
        <div
          className="flex flex-col justify-between px-4 py-3.5"
          style={{ borderRight: "1px solid var(--border-hairline)" }}
        >
          <div className="flex items-center justify-between text-[12px]">
            <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text-secondary)]">
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: wattsColor }}
              />
              实时功率
            </span>
            <span className="tnum text-[var(--text-muted)]">
              {battery && battery.voltage_volts > 0
                ? `${battery.voltage_volts.toFixed(2)} V`
                : "-- V"}
            </span>
          </div>
          <div className="mt-1.5 flex items-baseline gap-1">
            <span className="kpi-value" style={{ color: wattsColor }}>
              {formattedWatts}
            </span>
            <span className="text-[13px] font-medium text-[var(--text-secondary)]">
              W
            </span>
          </div>
          <div className="mt-2.5 flex items-center justify-between gap-2 text-[12px] text-[var(--text-muted)]">
            <span>{battery?.power_online ? "交流适配器" : "直流电池供电"}</span>
            <span className="tnum">
              峰值 {powerStats.peak > 0 ? "+" : ""}
              {powerStats.peak.toFixed(1)} W
            </span>
          </div>
        </div>

        {/* 3. 电池健康（点击直达） */}
        <button
          type="button"
          onClick={() => onNavigate("battery")}
          className="flex cursor-pointer flex-col justify-between px-4 py-3.5 text-left transition-colors hover:bg-[var(--bg-row-hover)]"
          style={{ borderRight: "1px solid var(--border-hairline)" }}
        >
          <div className="flex items-center justify-between text-[12px]">
            <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text-secondary)]">
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: "var(--sem-green)" }}
              />
              电池健康度
            </span>
            <ChevronRight className="h-3.5 w-3.5 text-[var(--text-muted)]" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-1">
            <span className="kpi-value text-[var(--text-primary)]">
              {battery?.has_battery && battery.health_percent > 0
                ? battery.health_percent.toFixed(1)
                : "--"}
            </span>
            <span className="text-[13px] font-medium text-[var(--text-secondary)]">
              %
            </span>
          </div>
          <div className="mt-2.5 flex items-center justify-between gap-2 text-[12px] text-[var(--text-muted)]">
            <span className="tnum">
              {battery?.has_battery ? `循环 ${battery.cycle_count} 次` : "--"}
            </span>
            <span className="tnum">
              {battery?.has_battery && battery.health_percent > 0
                ? `损耗 ${Math.max(0, 100 - battery.health_percent).toFixed(1)}%`
                : "--"}
            </span>
          </div>
        </button>

        {/* 4. 电源计划与睡眠引擎 */}
        <div className="flex flex-col justify-between px-4 py-3.5">
          <div className="flex items-center justify-between text-[12px]">
            <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text-secondary)]">
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: "var(--sem-violet)" }}
              />
              电源计划
            </span>
            <span className="text-[var(--text-muted)]">
              {systemContext?.supports_hibernate ? "支持休眠" : "未启用休眠"}
            </span>
          </div>
          <div
            className="mt-1.5 truncate text-[20px] leading-snug font-semibold tracking-tight text-[var(--text-primary)]"
            title={
              battery?.active_power_scheme ||
              systemContext?.active_power_scheme ||
              "未知"
            }
          >
            {battery?.active_power_scheme ||
              systemContext?.active_power_scheme ||
              "检测中"}
          </div>
          <div className="mt-2.5 flex items-center justify-between gap-2 text-[12px] text-[var(--text-muted)]">
            <span>待机引擎</span>
            <span className="truncate font-medium text-[var(--text-secondary)]">
              {formatSleepModeLabel(systemContext?.sleep_mode)}
            </span>
          </div>
        </div>
      </section>

      {/* 主体左右分栏：左侧示波器 + 规格矩阵，右侧 Inspector 检查器 */}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* 左侧主遥测画布 */}
        <div className="flex min-w-0 flex-1 flex-col p-4">
          <div className="mb-2.5 flex items-baseline justify-between gap-3">
            <div className="flex items-baseline gap-2.5">
              <h2 className="section-title">实时充放电功率</h2>
              <span className="text-[12px] text-[var(--text-muted)]">
                Win32 IOCTL · 正值充电 / 负值放电
              </span>
            </div>
            <div className="tnum flex items-center gap-4 text-[12px] text-[var(--text-secondary)]">
              <span>
                均值 {powerStats.avg > 0 ? "+" : ""}
                {powerStats.avg.toFixed(1)} W
              </span>
              <span className="text-[var(--text-muted)]">
                {powerHistory.length}/{MAX_POINTS} 点
              </span>
            </div>
          </div>

          {/* Argus 风格 1px 正交网格图表框（自适应撑满窗口黄金高度） */}
          <div
            className="min-h-[260px] flex-1 rounded-[4px] border p-1"
            style={{
              borderColor: "var(--border-hairline)",
              backgroundColor: "var(--bg-surface)",
            }}
          >
            <EChartBox
              option={chartOption}
              height="100%"
              theme={theme}
              notMerge={false}
            />
          </div>

          {/* 无边框硬件遥测规格矩阵（清晰字号与字重层次） */}
          <div
            className="mt-5 grid grid-cols-2 gap-x-8 gap-y-4 border-t pt-4 sm:grid-cols-3"
            style={{ borderColor: "var(--border-hairline)" }}
          >
            <div>
              <div className="text-[12px] font-medium text-[var(--text-muted)]">
                当前剩余容量
              </div>
              <div className="metric-value mt-1 text-[var(--text-primary)]">
                {battery?.has_battery
                  ? `${battery.remaining_mwh.toLocaleString()} mWh`
                  : "--"}
              </div>
            </div>
            <div>
              <div className="text-[12px] font-medium text-[var(--text-muted)]">
                当前满充容量
              </div>
              <div className="metric-value mt-1 text-[var(--text-primary)]">
                {battery?.has_battery
                  ? `${battery.full_charge_mwh.toLocaleString()} mWh`
                  : "--"}
              </div>
            </div>
            <div>
              <div className="text-[12px] font-medium text-[var(--text-muted)]">
                出厂设计容量
              </div>
              <div className="metric-value mt-1 text-[var(--text-primary)]">
                {battery?.has_battery
                  ? `${battery.design_capacity_mwh.toLocaleString()} mWh`
                  : "--"}
              </div>
            </div>
            <div>
              <div className="text-[12px] font-medium text-[var(--text-muted)]">
                实时端电压
              </div>
              <div className="metric-value mt-1 text-[var(--text-primary)]">
                {battery && battery.voltage_volts > 0
                  ? `${battery.voltage_volts.toFixed(2)} V`
                  : "--"}
              </div>
            </div>
            <div>
              <div className="text-[12px] font-medium text-[var(--text-muted)]">
                电池循环计数
              </div>
              <div className="metric-value mt-1 text-[var(--text-primary)]">
                {battery?.has_battery ? `${battery.cycle_count} 次` : "--"}
              </div>
            </div>
            <div>
              <div className="text-[12px] font-medium text-[var(--text-muted)]">
                设备型号
              </div>
              <div
                className="font-code mt-1 truncate text-[15px] font-medium text-[var(--text-primary)]"
                title={systemContext?.device_model || ""}
              >
                {systemContext?.device_model || "--"}
              </div>
            </div>
          </div>
        </div>

        {/* 右侧检查器（Argus Right Inspector Drawer） */}
        <aside
          className="flex w-full shrink-0 flex-col border-t lg:w-[320px] lg:border-t-0 lg:border-l"
          style={{ borderColor: "var(--border-hairline)" }}
        >
          {/* 区块 1：最近一次睡眠摘要 */}
          <div
            className="border-b p-4"
            style={{ borderColor: "var(--border-hairline)" }}
          >
            <div className="flex items-center justify-between">
              <span className="section-title">最近一次睡眠</span>
              <button
                type="button"
                onClick={() => onNavigate("sleep")}
                className="inline-flex cursor-pointer items-center gap-0.5 text-[12.5px] font-medium transition-opacity hover:opacity-80"
                style={{ color: "var(--accent)" }}
              >
                时间轴
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>

            {sleepLoading ? (
              <div className="mt-3 space-y-2">
                <div
                  className="h-3.5 w-3/4 animate-pulse rounded"
                  style={{ backgroundColor: "var(--bg-control)" }}
                />
                <div
                  className="h-3.5 w-1/2 animate-pulse rounded"
                  style={{ backgroundColor: "var(--bg-control)" }}
                />
              </div>
            ) : latestSession ? (
              <div className="mt-3 space-y-2.5 text-[13px]">
                <div className="flex items-center justify-between">
                  <span className="text-[var(--text-muted)]">诊断结论</span>
                  <span
                    className="inline-flex items-center gap-1.5 font-semibold"
                    style={{
                      color: latestSession.is_abnormal
                        ? "var(--sem-rose)"
                        : "var(--sem-green)",
                    }}
                  >
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{
                        backgroundColor: latestSession.is_abnormal
                          ? "var(--sem-rose)"
                          : "var(--sem-green)",
                      }}
                    />
                    {latestSession.is_abnormal ? "检测到异常" : "表现正常"}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[var(--text-muted)]">开始时间</span>
                  <span className="tnum font-medium text-[var(--text-primary)]">
                    {formatShortTimestamp(latestSession.start_time)}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[var(--text-muted)]">持续时长</span>
                  <span className="tnum font-medium text-[var(--text-primary)]">
                    {formatDuration(latestSession.duration_secs)}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[var(--text-muted)]">耗电速率</span>
                  <span className="tnum font-medium text-[var(--text-primary)]">
                    {latestSession.drain_rate_per_hour !== null
                      ? `${latestSession.drain_rate_per_hour.toFixed(2)} %/h`
                      : "无明显掉电"}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="shrink-0 text-[var(--text-muted)]">
                    唤醒来源
                  </span>
                  <span
                    className="truncate text-right font-medium text-[var(--text-primary)]"
                    title={
                      latestSession.wake_source_friendly ||
                      latestSession.wake_source
                    }
                  >
                    {latestSession.wake_source_friendly ||
                      latestSession.wake_source ||
                      "未知"}
                  </span>
                </div>
              </div>
            ) : (
              <p className="mt-3 text-[12.5px] text-[var(--text-muted)]">
                暂未采集到近期睡眠会话，可进入「睡眠与唤醒」刷新或导入 XML。
              </p>
            )}
          </div>

          {/* 区块 2：防息屏雷达速览 */}
          <div className="flex-1 p-4">
            <div className="flex items-center justify-between">
              <span className="section-title">防息屏雷达</span>
              <button
                type="button"
                onClick={() => onNavigate("requests")}
                className="inline-flex cursor-pointer items-center gap-0.5 text-[12.5px] font-medium transition-opacity hover:opacity-80"
                style={{ color: "var(--accent)" }}
              >
                详细扫描
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>

            {requestsLoading ? (
              <div className="mt-3 space-y-2">
                <div
                  className="h-3.5 w-2/3 animate-pulse rounded"
                  style={{ backgroundColor: "var(--bg-control)" }}
                />
                <div
                  className="h-3.5 w-1/2 animate-pulse rounded"
                  style={{ backgroundColor: "var(--bg-control)" }}
                />
              </div>
            ) : !systemContext?.is_elevated ||
              requestsData?.requires_elevation ? (
              <div className="mt-3 space-y-3 text-[12.5px]">
                <p className="leading-relaxed text-[var(--text-secondary)]">
                  读取内核电源锁（<code className="text-[12px]">powercfg /requests</code>）需要管理员权限。
                </p>
                <button
                  type="button"
                  onClick={onRestartAdmin}
                  className="slumber-btn slumber-btn-accent"
                >
                  以管理员重启解锁
                </button>
              </div>
            ) : activeLockCount === 0 ? (
              <div className="mt-3 space-y-1.5 text-[12.5px]">
                <div
                  className="inline-flex items-center gap-1.5 font-semibold"
                  style={{ color: "var(--sem-green)" }}
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ backgroundColor: "var(--sem-green)" }}
                  />
                  当前无活跃电源锁
                </div>
                <p className="text-[var(--text-muted)]">
                  没有任何进程或驱动正在阻止系统自动息屏或进入睡眠。
                </p>
              </div>
            ) : (
              <div className="mt-3 space-y-2.5 text-[12.5px]">
                <div className="flex items-center justify-between">
                  <span className="text-[var(--text-muted)]">活跃电源锁</span>
                  <span
                    className="tnum font-semibold"
                    style={{ color: "var(--sem-amber)" }}
                  >
                    {activeLockCount} 项
                  </span>
                </div>
                <div className="tnum flex items-center justify-between text-[12px] text-[var(--text-secondary)]">
                  <span>DISPLAY {displayLockCount}</span>
                  <span>SYSTEM {systemLockCount}</span>
                </div>
                <div
                  className="space-y-2 border-t pt-2.5"
                  style={{ borderColor: "var(--border-hairline)" }}
                >
                  {requestsData?.items.slice(0, 3).map((item, idx) => (
                    <div
                      key={`${item.target}-${idx}`}
                      className="flex items-center justify-between gap-2 text-[12px]"
                    >
                      <span
                        className="font-code truncate text-[var(--text-primary)]"
                        title={item.target}
                      >
                        {item.target.split("\\").pop() || item.target}
                      </span>
                      <span className="font-code shrink-0 text-[11.5px] text-[var(--text-muted)]">
                        {item.category}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* 区块 3：快捷控制（屏幕刷新率快切 + Keep Awake + 自动省电直达） */}
          <div
            className="border-t p-4"
            style={{ borderColor: "var(--border-hairline)" }}
          >
            <div className="flex items-center justify-between">
              <span className="section-title">快捷控制</span>
              <button
                type="button"
                onClick={() => onNavigate("automation")}
                className="inline-flex cursor-pointer items-center gap-0.5 text-[12.5px] font-medium transition-opacity hover:opacity-80"
                style={{ color: "var(--accent)" }}
              >
                自动省电
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="mt-3 space-y-2.5 text-[12.5px]">
              {/* 刷新率快切 */}
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
                  <Monitor className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                  <span>屏幕刷新率</span>
                </span>

                {quickRatePair && quickRatePair.canToggle ? (
                  <div className="slumber-segmented">
                    {[quickRatePair.low, quickRatePair.high].map((hz) => {
                      const active = displayState?.current_hz === hz;
                      return (
                        <button
                          key={hz}
                          type="button"
                          disabled={quickHzBusy}
                          data-active={active}
                          onClick={() => void handleQuickHzSwitch(hz)}
                          className="slumber-segmented-item tnum !h-[22px] !px-2"
                        >
                          {hz}Hz
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <span className="tnum font-medium text-[var(--text-primary)]">
                    {displayState ? `${displayState.current_hz} Hz` : "--"}
                  </span>
                )}
              </div>

              {/* Keep Awake 快捷开关 */}
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => onNavigate("requests")}
                  className="inline-flex min-w-0 cursor-pointer items-center gap-1.5 text-left text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  title="前往防息屏雷达配置 Keep Awake 详细模式"
                >
                  <Coffee
                    className="h-3.5 w-3.5 shrink-0"
                    style={{
                      color: keepAwakeStatus?.active
                        ? "var(--sem-amber)"
                        : "var(--text-muted)",
                    }}
                  />
                  <span className="truncate">{keepAwakeBrief}</span>
                </button>

                <button
                  type="button"
                  disabled={quickAwakeBusy}
                  onClick={() => void handleQuickKeepAwakeToggle()}
                  className="slumber-btn !h-[26px] shrink-0 !px-2.5 !text-[12px]"
                  style={
                    keepAwakeStatus?.active
                      ? {
                          borderColor: "var(--accent-border)",
                          backgroundColor: "var(--accent-bg)",
                          color: "var(--accent)",
                        }
                      : undefined
                  }
                  title={
                    keepAwakeStatus?.active
                      ? "立即停止临时常亮"
                      : "一键开启 30 分钟临时常亮（拔电自动停止）"
                  }
                >
                  {quickAwakeBusy && (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  )}
                  {keepAwakeStatus?.active ? "关闭常亮" : "常亮 30m"}
                </button>
              </div>

              {quickError && (
                <div
                  className="text-[12px]"
                  style={{ color: "var(--sem-rose)" }}
                >
                  {quickError}
                </div>
              )}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
