import { useEffect, useMemo, useState } from "react";
import type * as echarts from "echarts";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Battery,
  BatteryCharging,
  CheckCircle2,
  Cpu,
  HeartPulse,
  Moon,
  PlugZap,
  ShieldAlert,
  ShieldCheck,
  Zap,
} from "lucide-react";
import EChartBox from "../components/EChartBox";
import {
  getLiveBattery,
  getPowerRequests,
  getSleepDiagnostics,
} from "../services/api";
import type {
  LiveBatterySnapshot,
  PowerRequestsData,
  SleepDiagnosticsData,
  SystemContext,
} from "../types/slumber";

export type NavTab = "overview" | "sleep" | "requests" | "battery";

export interface OverviewPageProps {
  isActive: boolean;
  theme: "dark" | "light";
  systemContext: SystemContext | null;
  onNavigate: (tab: NavTab) => void;
  onRestartAdmin: () => void;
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
  if (hours > 0) {
    return `${hours} 小时 ${mins} 分钟`;
  }
  return `${Math.max(1, mins)} 分钟`;
}

function formatMinutes(minutes: number | null): string {
  if (minutes === null || minutes <= 0 || minutes > 60 * 72) return "计算中";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `约 ${m} 分钟`;
  return `约 ${h} 小时 ${m} 分钟`;
}

function formatSleepModeLabel(mode?: string): string {
  const normalized = (mode ?? "").toLowerCase();
  if (normalized.includes("s0") || normalized.includes("modern")) {
    return "Modern Standby (S0ix)";
  }
  if (normalized.includes("s3")) {
    return "传统待机 (S3)";
  }
  return mode || "检测中...";
}

function getBatteryStateMeta(snapshot: LiveBatterySnapshot | null) {
  if (!snapshot || !snapshot.has_battery || snapshot.state === "no_battery") {
    return {
      label: "交流电源直供（无电池）",
      badgeClass: "border-zinc-500/30 bg-zinc-500/10 text-[var(--text-secondary)]",
      accentColor: "#6366f1",
    };
  }
  if (snapshot.state === "charging") {
    return {
      label: "正在充电",
      badgeClass: "border-emerald-500/30 bg-emerald-500/15 text-emerald-500",
      accentColor: "#10b981",
    };
  }
  if (snapshot.state === "discharging") {
    return {
      label: "电池放电中",
      badgeClass: "border-amber-500/30 bg-amber-500/15 text-amber-500",
      accentColor: "#f59e0b",
    };
  }
  return {
    label: "已接通电源（满电待机）",
    badgeClass: "border-indigo-500/30 bg-indigo-500/15 text-indigo-400",
    accentColor: "#6366f1",
  };
}

export default function OverviewPage({
  isActive,
  theme,
  systemContext,
  onNavigate,
  onRestartAdmin,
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

  // 每 2 秒链式轮询实时电池与功耗（仅在总览页可见时运行，防止叠栈且后台零消耗）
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
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
    };
  }, [isActive]);

  // 异步加载最近一次睡眠速报 & 防息屏速览
  useEffect(() => {
    let active = true;

    getSleepDiagnostics()
      .then((res) => {
        if (active) setSleepData(res);
      })
      .catch(() => {
        // 静默容错，不影响主仪表盘
      })
      .finally(() => {
        if (active) setSleepLoading(false);
      });

    getPowerRequests()
      .then((res) => {
        if (active) setRequestsData(res);
      })
      .catch(() => {
        // 静默容错
      })
      .finally(() => {
        if (active) setRequestsLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const stateMeta = getBatteryStateMeta(battery);

  const powerStats = useMemo(() => {
    if (powerHistory.length === 0) {
      return { avg: 0, peak: 0 };
    }
    const vals = powerHistory.map((p) => p.watts);
    const sum = vals.reduce((acc, v) => acc + v, 0);
    const peak = vals.reduce(
      (max, v) => (Math.abs(v) > Math.abs(max) ? v : max),
      0,
    );
    return {
      avg: sum / vals.length,
      peak,
    };
  }, [powerHistory]);

  const chartOption = useMemo<echarts.EChartsOption>(() => {
    const isDark = theme === "dark";
    const axisLabelColor = isDark ? "#71717a" : "#64748b";
    const splitLineColor = isDark
      ? "rgba(255,255,255,0.06)"
      : "rgba(15,23,42,0.07)";
    const tooltipBg = isDark ? "rgba(18,18,24,0.95)" : "rgba(255,255,255,0.96)";
    const tooltipBorder = isDark
      ? "rgba(255,255,255,0.12)"
      : "rgba(15,23,42,0.12)";
    const tooltipText = isDark ? "#f4f4f5" : "#0f172a";

    const latestWatts =
      powerHistory.length > 0
        ? powerHistory[powerHistory.length - 1].watts
        : 0;
    const lineColor =
      latestWatts > 0.1
        ? "#10b981"
        : latestWatts < -0.1
          ? "#f59e0b"
          : "#6366f1";

    return {
      animationDuration: 300,
      grid: {
        top: 18,
        right: 18,
        bottom: 28,
        left: 48,
      },
      tooltip: {
        trigger: "axis",
        backgroundColor: tooltipBg,
        borderColor: tooltipBorder,
        borderWidth: 1,
        textStyle: {
          color: tooltipText,
          fontSize: 12,
        },
        formatter: (params: unknown) => {
          const list = Array.isArray(params) ? params : [params];
          const first = list[0] as {
            dataIndex?: number;
            axisValue?: string;
            value?: number;
          };
          if (!first) return "";
          const idx = first.dataIndex ?? 0;
          const pt = powerHistory[idx];
          const w = typeof first.value === "number" ? first.value : 0;
          const sign = w > 0 ? "+" : "";
          const tag = w > 0.05 ? "充电" : w < -0.05 ? "放电" : "待机";
          return `
            <div style="font-family: ui-monospace, SFMono-Regular, monospace;">
              <div style="color:${axisLabelColor};margin-bottom:4px;">${first.axisValue ?? ""}</div>
              <div>功率：<b>${sign}${w.toFixed(2)} W</b> (${tag})</div>
              ${pt ? `<div>电量：<b>${pt.percent}%</b></div>` : ""}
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
        axisLabel: {
          color: axisLabelColor,
          fontSize: 11,
          margin: 10,
        },
      },
      yAxis: {
        type: "value",
        scale: true,
        axisLine: { show: false },
        axisTick: { show: false },
        splitLine: {
          lineStyle: {
            color: splitLineColor,
            type: "dashed",
          },
        },
        axisLabel: {
          color: axisLabelColor,
          fontSize: 11,
          formatter: "{value} W",
        },
      },
      series: [
        {
          name: "实时功率",
          type: "line",
          smooth: 0.25,
          showSymbol: false,
          symbolSize: 6,
          data: powerHistory.map((p) => p.watts),
          lineStyle: {
            width: 2.2,
            color: lineColor,
          },
          itemStyle: {
            color: lineColor,
          },
          areaStyle: {
            color: {
              type: "linear",
              x: 0,
              y: 0,
              x2: 0,
              y2: 1,
              colorStops: [
                {
                  offset: 0,
                  color:
                    latestWatts > 0.1
                      ? "rgba(16, 185, 129, 0.28)"
                      : latestWatts < -0.1
                        ? "rgba(245, 158, 11, 0.26)"
                        : "rgba(99, 102, 241, 0.24)",
                },
                {
                  offset: 1,
                  color: "rgba(99, 102, 241, 0.0)",
                },
              ],
            },
          },
          markLine: {
            silent: true,
            symbol: "none",
            lineStyle: {
              color: isDark
                ? "rgba(255,255,255,0.18)"
                : "rgba(15,23,42,0.18)",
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

  const wattsColorClass = !battery
    ? "text-[var(--text-primary)]"
    : battery.power_watts > 0.05
      ? "text-emerald-500"
      : battery.power_watts < -0.05
        ? "text-amber-500"
        : "text-[var(--text-primary)]";

  return (
    <div className="space-y-5 pb-6">
      {batteryError && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-500">
          实时电池数据采集异常：{batteryError}
        </div>
      )}

      {/* 核心 KPI 4 卡行 */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        {/* 1. 电量与状态 */}
        <div className="slumber-card p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[var(--text-secondary)]">
              当前电量与状态
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--bg-subtle)] text-emerald-500">
              {battery?.state === "charging" ? (
                <BatteryCharging className="h-4 w-4" />
              ) : (
                <Battery className="h-4 w-4" />
              )}
            </span>
          </div>

          <div className="mt-3 flex items-baseline gap-2">
            <span className="font-mono text-3xl font-bold tracking-tight tabular-nums text-[var(--text-primary)]">
              {battery?.has_battery ? `${battery.percent}%` : "AC"}
            </span>
            <span
              className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${stateMeta.badgeClass}`}
            >
              {stateMeta.label}
            </span>
          </div>

          <div className="mt-3.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
            <div
              className="h-full rounded-full transition-all duration-500"
              style={{
                width: `${battery?.has_battery ? Math.min(100, Math.max(0, battery.percent)) : 100}%`,
                backgroundColor: stateMeta.accentColor,
              }}
            />
          </div>

          <div className="mt-3 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
            <span className="font-mono tabular-nums">
              {battery?.has_battery
                ? `${battery.remaining_mwh.toLocaleString()} / ${battery.full_charge_mwh.toLocaleString()} mWh`
                : "未检测到电池"}
            </span>
            <span>
              {battery?.state === "discharging"
                ? `剩余 ${formatMinutes(battery.estimated_minutes)}`
                : battery?.state === "charging"
                  ? battery.estimated_minutes
                    ? `${formatMinutes(battery.estimated_minutes)}充满`
                    : "充电中"
                  : "外部供电"}
            </span>
          </div>
        </div>

        {/* 2. 实时功率与电压 */}
        <div className="slumber-card p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[var(--text-secondary)]">
              实时充放电功率
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--bg-subtle)] text-amber-500">
              <Zap className="h-4 w-4" />
            </span>
          </div>

          <div className="mt-3 flex items-baseline gap-1.5">
            <span
              className={`font-mono text-3xl font-bold tracking-tight tabular-nums ${wattsColorClass}`}
            >
              {formattedWatts}
            </span>
            <span className="font-mono text-sm font-medium text-[var(--text-secondary)]">
              W
            </span>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2 border-t border-[var(--border-subtle)] pt-3 text-xs">
            <div>
              <div className="text-[11px] text-[var(--text-muted)]">实时电压</div>
              <div className="mt-0.5 font-mono font-semibold tabular-nums text-[var(--text-primary)]">
                {battery && battery.voltage_volts > 0
                  ? `${battery.voltage_volts.toFixed(2)} V`
                  : "-- V"}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[var(--text-muted)]">供电方式</div>
              <div className="mt-0.5 flex items-center gap-1 font-medium text-[var(--text-primary)]">
                <PlugZap className="h-3.5 w-3.5 text-indigo-400" />
                {battery?.power_online ? "交流适配器" : "电池直流"}
              </div>
            </div>
          </div>
        </div>

        {/* 3. 电池健康度与循环次数 */}
        <button
          type="button"
          onClick={() => onNavigate("battery")}
          className="slumber-card slumber-card-interactive cursor-pointer p-5 text-left"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[var(--text-secondary)]">
              电池健康度与损耗
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--bg-subtle)] text-rose-500">
              <HeartPulse className="h-4 w-4" />
            </span>
          </div>

          <div className="mt-3 flex items-baseline gap-2">
            <span className="font-mono text-3xl font-bold tracking-tight tabular-nums text-[var(--text-primary)]">
              {battery?.has_battery && battery.health_percent > 0
                ? `${battery.health_percent.toFixed(1)}%`
                : "--"}
            </span>
            {battery?.has_battery && battery.health_percent > 0 && (
              <span className="text-xs text-[var(--text-muted)]">
                损耗 {Math.max(0, 100 - battery.health_percent).toFixed(1)}%
              </span>
            )}
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2 border-t border-[var(--border-subtle)] pt-3 text-xs">
            <div>
              <div className="text-[11px] text-[var(--text-muted)]">循环次数</div>
              <div className="mt-0.5 font-mono font-semibold tabular-nums text-[var(--text-primary)]">
                {battery?.has_battery ? `${battery.cycle_count} 次` : "--"}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[var(--text-muted)]">设计容量</div>
              <div className="mt-0.5 font-mono font-semibold tabular-nums text-[var(--text-primary)]">
                {battery?.design_capacity_mwh
                  ? `${(battery.design_capacity_mwh / 1000).toFixed(1)} Wh`
                  : "--"}
              </div>
            </div>
          </div>
        </button>

        {/* 4. 电源计划与睡眠模式 */}
        <div className="slumber-card p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[var(--text-secondary)]">
              电源计划与睡眠引擎
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--bg-subtle)] text-indigo-400">
              <Cpu className="h-4 w-4" />
            </span>
          </div>

          <div
            className="mt-3 truncate text-lg font-semibold text-[var(--text-primary)]"
            title={
              battery?.active_power_scheme ||
              systemContext?.active_power_scheme ||
              "未知"
            }
          >
            {battery?.active_power_scheme ||
              systemContext?.active_power_scheme ||
              "检测中..."}
          </div>

          <div className="mt-4 space-y-1.5 border-t border-[var(--border-subtle)] pt-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-[var(--text-muted)]">待机模式</span>
              <span className="font-medium text-indigo-400">
                {formatSleepModeLabel(systemContext?.sleep_mode)}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[var(--text-muted)]">休眠支持</span>
              <span className="text-[var(--text-secondary)]">
                {systemContext?.supports_hibernate ? "已启用" : "未启用"}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* 实时功耗曲线 */}
      <div className="slumber-card p-5">
        <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-500/15 text-indigo-400">
              <Activity className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                实时充放电功率波动
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                每 2 秒通过 Win32 原生电池 IOCTL 采集 · 正值为充电，负值为放电（保留近 60 点）
              </p>
            </div>
          </div>

          <div className="flex items-center gap-4 text-xs">
            <div className="flex items-center gap-1.5">
              <span className="text-[var(--text-muted)]">均值</span>
              <span className="font-mono font-semibold tabular-nums text-[var(--text-primary)]">
                {powerStats.avg > 0 ? "+" : ""}
                {powerStats.avg.toFixed(1)} W
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-[var(--text-muted)]">峰值</span>
              <span className="font-mono font-semibold tabular-nums text-[var(--text-primary)]">
                {powerStats.peak > 0 ? "+" : ""}
                {powerStats.peak.toFixed(1)} W
              </span>
            </div>
            <span className="rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">
              {powerHistory.length}/{MAX_POINTS}
            </span>
          </div>
        </div>

        <EChartBox
          option={chartOption}
          height={240}
          theme={theme}
          notMerge={false}
        />
      </div>

      {/* 底部双栏速报 */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* 最近一次睡眠异常速报 */}
        <div
          onClick={() => onNavigate("sleep")}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") onNavigate("sleep");
          }}
          className="slumber-card slumber-card-interactive flex cursor-pointer flex-col justify-between p-5"
        >
          <div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-500/15 text-indigo-400">
                  <Moon className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                    最近一次睡眠速报
                  </h3>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    {sleepData?.source_kind
                      ? `引擎：${formatSleepModeLabel(sleepData.capabilities.active_mode)}`
                      : "睡眠与唤醒诊断摘要"}
                  </p>
                </div>
              </div>
              <span className="inline-flex items-center gap-1 text-xs font-medium text-indigo-400">
                详情
                <ArrowRight className="h-3.5 w-3.5" />
              </span>
            </div>

            <div className="mt-4">
              {sleepLoading ? (
                <div className="space-y-2.5">
                  <div className="h-4 w-2/3 animate-pulse rounded bg-[var(--bg-subtle)]" />
                  <div className="h-4 w-1/2 animate-pulse rounded bg-[var(--bg-subtle)]" />
                </div>
              ) : latestSession ? (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    {latestSession.is_abnormal ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/30 bg-rose-500/15 px-2.5 py-0.5 text-[11px] font-medium text-rose-500">
                        <AlertTriangle className="h-3 w-3" />
                        检测到异常掉电或异常唤醒
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-medium text-emerald-500">
                        <CheckCircle2 className="h-3 w-3" />
                        本次睡眠状态正常
                      </span>
                    )}
                    <span className="font-mono text-xs tabular-nums text-[var(--text-muted)]">
                      {latestSession.start_time}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 rounded-xl bg-[var(--bg-subtle)] p-3 text-xs">
                    <div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        睡眠时长
                      </div>
                      <div className="mt-0.5 font-mono font-semibold tabular-nums text-[var(--text-primary)]">
                        {formatDuration(latestSession.duration_secs)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        每小时掉电
                      </div>
                      <div className="mt-0.5 font-mono font-semibold tabular-nums text-[var(--text-primary)]">
                        {latestSession.drain_rate_per_hour !== null
                          ? `${latestSession.drain_rate_per_hour.toFixed(2)}%/h`
                          : latestSession.drain_percent !== null
                            ? `-${latestSession.drain_percent.toFixed(1)}%`
                            : "无明显掉电"}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        唤醒来源
                      </div>
                      <div
                        className="mt-0.5 truncate font-medium text-[var(--text-primary)]"
                        title={
                          latestSession.wake_source_friendly ||
                          latestSession.wake_source
                        }
                      >
                        {latestSession.wake_source_friendly ||
                          latestSession.wake_source ||
                          "未知"}
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="rounded-xl bg-[var(--bg-subtle)] p-4 text-xs text-[var(--text-secondary)]">
                  暂未检测到近期睡眠记录，点击进入「睡眠与唤醒诊断」查看详情或导入 SleepStudy XML。
                </div>
              )}
            </div>
          </div>
        </div>

        {/* 防息屏雷达速览 */}
        <div
          onClick={() => onNavigate("requests")}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") onNavigate("requests");
          }}
          className="slumber-card slumber-card-interactive flex cursor-pointer flex-col justify-between p-5"
        >
          <div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/15 text-amber-500">
                  <ShieldAlert className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                    防息屏雷达速览
                  </h3>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    实时检测阻止自动息屏与睡眠的进程和驱动
                  </p>
                </div>
              </div>
              <span className="inline-flex items-center gap-1 text-xs font-medium text-indigo-400">
                进入雷达
                <ArrowRight className="h-3.5 w-3.5" />
              </span>
            </div>

            <div className="mt-4">
              {requestsLoading ? (
                <div className="space-y-2.5">
                  <div className="h-4 w-2/3 animate-pulse rounded bg-[var(--bg-subtle)]" />
                  <div className="h-4 w-1/2 animate-pulse rounded bg-[var(--bg-subtle)]" />
                </div>
              ) : !systemContext?.is_elevated ||
                requestsData?.requires_elevation ? (
                <div className="flex flex-col gap-3 rounded-xl border border-amber-500/25 bg-amber-500/[0.06] p-3.5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="text-xs leading-relaxed text-[var(--text-secondary)]">
                    当前为标准权限，需管理员权限调用{" "}
                    <code className="font-mono text-[var(--text-primary)]">
                      powercfg /requests
                    </code>{" "}
                    扫描活跃电源锁。
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onRestartAdmin();
                    }}
                    className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-amber-400"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    提权重启
                  </button>
                </div>
              ) : activeLockCount === 0 ? (
                <div className="flex items-center gap-3 rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-3.5 text-xs text-emerald-500">
                  <CheckCircle2 className="h-5 w-5 shrink-0" />
                  <div>
                    <div className="font-semibold">当前无活跃电源锁</div>
                    <div className="mt-0.5 text-[var(--text-secondary)]">
                      没有任何程序或驱动正在阻止系统自动息屏或进入睡眠。
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="rounded-full border border-amber-500/30 bg-amber-500/15 px-2.5 py-0.5 font-mono font-semibold tabular-nums text-amber-500">
                      共 {activeLockCount} 个活跃电源锁
                    </span>
                    {displayLockCount > 0 && (
                      <span className="text-[var(--text-muted)]">
                        阻止息屏 {displayLockCount}
                      </span>
                    )}
                    {systemLockCount > 0 && (
                      <span className="text-[var(--text-muted)]">
                        阻止睡眠 {systemLockCount}
                      </span>
                    )}
                  </div>
                  <div className="space-y-1.5">
                    {requestsData?.items.slice(0, 2).map((item, idx) => (
                      <div
                        key={`${item.category}-${item.target}-${idx}`}
                        className="flex items-center justify-between gap-2 rounded-lg bg-[var(--bg-subtle)] px-3 py-2 text-xs"
                      >
                        <span className="truncate font-mono text-[var(--text-primary)]">
                          {item.target}
                        </span>
                        <span className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-500">
                          {item.category}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
