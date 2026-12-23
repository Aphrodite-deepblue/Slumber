import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type * as echarts from "echarts";
import {
  Activity,
  AlertTriangle,
  BatteryCharging,
  Clock,
  Cpu,
  HardDrive,
  HeartPulse,
  Laptop,
  RefreshCw,
  Repeat,
  TrendingDown,
} from "lucide-react";
import EChartBox from "../components/EChartBox";
import { getBatteryReport } from "../services/api";
import type {
  BatteryHardwareInfo,
  BatteryReportData,
  BatteryUsagePoint,
} from "../types/slumber";

interface BatteryHealthPageProps {
  theme: "dark" | "light";
}

function formatRuntime(secs: number | null | undefined): string {
  if (secs === null || secs === undefined || !Number.isFinite(secs) || secs <= 0) {
    return "--";
  }
  const totalMinutes = Math.round(secs / 60);
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours > 0 && mins > 0) return `${hours} 小时 ${mins} 分钟`;
  if (hours > 0) return `${hours} 小时`;
  return `${mins} 分钟`;
}

function formatShortDateTime(raw: string): string {
  if (!raw) return "--";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) {
    return raw.replace("T", " ").slice(5, 16);
  }
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  return `${mm}-${dd} ${hh}:${mi}`;
}

function formatFullDateTime(raw: string): string {
  if (!raw) return "--";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) {
    return raw.replace("T", " ").slice(0, 19);
  }
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}`;
}

function formatUsageDuration(secs: number): string {
  if (!Number.isFinite(secs) || secs <= 0) return "< 1 分钟";
  const mins = Math.round(secs / 60);
  if (mins < 60) return `${Math.max(1, mins)} 分钟`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h} 小时 ${m} 分钟` : `${h} 小时`;
}

function getUsageStateKind(point: BatteryUsagePoint): "suspend" | "ac" | "dc" {
  const t = point.entry_type.toLowerCase();
  if (
    t.includes("suspend") ||
    t.includes("standby") ||
    t.includes("sleep") ||
    t.includes("hibernate")
  ) {
    return "suspend";
  }
  return point.ac ? "ac" : "dc";
}

function getUsageStateLabel(point: BatteryUsagePoint): string {
  const kind = getUsageStateKind(point);
  if (kind === "suspend") {
    return point.ac ? "睡眠待机 (插电)" : "睡眠待机 (电池)";
  }
  return kind === "ac" ? "插电使用 (AC)" : "电池供电 (DC)";
}

function getHealthBadge(health: number, isDark: boolean) {
  if (health >= 85) {
    return {
      label: "状态极佳",
      textCls: isDark ? "text-emerald-400" : "text-emerald-600",
      badgeCls: isDark
        ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
        : "bg-emerald-50 text-emerald-700 border-emerald-200",
      barCls: "bg-emerald-500",
    };
  }
  if (health >= 70) {
    return {
      label: "轻度损耗",
      textCls: isDark ? "text-amber-400" : "text-amber-600",
      badgeCls: isDark
        ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
        : "bg-amber-50 text-amber-700 border-amber-200",
      barCls: "bg-amber-500",
    };
  }
  return {
    label: "明显老化",
    textCls: isDark ? "text-rose-400" : "text-rose-600",
    badgeCls: isDark
      ? "bg-rose-500/15 text-rose-300 border-rose-500/30"
      : "bg-rose-50 text-rose-700 border-rose-200",
    barCls: "bg-rose-500",
  };
}

export default function BatteryHealthPage({ theme }: BatteryHealthPageProps) {
  const isDark = theme === "dark";

  const [report, setReport] = useState<BatteryReportData | null>(null);
  const [selectedBatteryIdx, setSelectedBatteryIdx] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const requestSeqRef = useRef(0);

  const loadReport = useCallback(async (isManual = false) => {
    const reqId = ++requestSeqRef.current;
    try {
      if (isManual) setRefreshing(true);
      else setLoading(true);
      setError(null);
      const data = await getBatteryReport();
      if (reqId !== requestSeqRef.current) return;
      setReport(data);
      setSelectedBatteryIdx(0);
    } catch (err) {
      if (reqId !== requestSeqRef.current) return;
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (reqId === requestSeqRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadReport(false);
  }, [loadReport]);

  const activeBattery: BatteryHardwareInfo | null = useMemo(() => {
    if (!report || report.batteries.length === 0) return null;
    return report.batteries[selectedBatteryIdx] ?? report.batteries[0];
  }, [report, selectedBatteryIdx]);

  // 历史容量衰减曲线 ECharts Option
  const historyChartOption = useMemo<echarts.EChartsOption>(() => {
    const history = report?.history ?? [];
    const dates = history.map((p) => p.date);
    const designValues = history.map((p) => p.design_capacity_mwh);
    const fullChargeValues = history.map((p) => p.full_charge_mwh);
    const cycleValues = history.map((p) =>
      p.cycle_count > 0 ? p.cycle_count : null
    );
    const hasCycles = history.some((p) => p.cycle_count > 0);

    const allCaps = [
      ...designValues.filter((v) => v > 0),
      ...fullChargeValues.filter((v) => v > 0),
    ];
    const minCap = allCaps.length > 0 ? Math.min(...allCaps) : 0;
    const maxCap = allCaps.length > 0 ? Math.max(...allCaps) : 100000;
    const yMin = Math.max(0, Math.floor((minCap * 0.88) / 1000) * 1000);
    const yMax = Math.ceil((maxCap * 1.06) / 1000) * 1000;

    const axisLabelColor = isDark ? "#a1a1aa" : "#52525b";
    const splitLineColor = isDark
      ? "rgba(63, 63, 70, 0.45)"
      : "rgba(228, 228, 231, 0.9)";
    const tooltipBg = isDark ? "#18181b" : "#ffffff";
    const tooltipBorder = isDark ? "#27272a" : "#e4e4e7";
    const tooltipText = isDark ? "#f4f4f5" : "#18181b";

    const series: echarts.SeriesOption[] = [
      {
        name: "设计容量 (mWh)",
        type: "line",
        symbol: "none",
        lineStyle: {
          width: 1.8,
          type: "dashed",
          color: isDark ? "#71717a" : "#94a3b8",
        },
        itemStyle: { color: isDark ? "#71717a" : "#94a3b8" },
        data: designValues,
      },
      {
        name: "满充容量 (mWh)",
        type: "line",
        smooth: 0.25,
        showSymbol: history.length <= 30,
        symbolSize: 5,
        lineStyle: {
          width: 2.4,
          color: isDark ? "#34d399" : "#059669",
        },
        itemStyle: { color: isDark ? "#34d399" : "#059669" },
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
                color: isDark
                  ? "rgba(52, 211, 153, 0.28)"
                  : "rgba(16, 185, 129, 0.22)",
              },
              {
                offset: 1,
                color: isDark
                  ? "rgba(52, 211, 153, 0.01)"
                  : "rgba(16, 185, 129, 0.01)",
              },
            ],
          },
        },
        data: fullChargeValues,
      },
    ];

    if (hasCycles) {
      series.push({
        name: "循环次数",
        type: "line",
        yAxisIndex: 1,
        smooth: 0.2,
        connectNulls: true,
        showSymbol: false,
        lineStyle: {
          width: 1.8,
          color: isDark ? "#a78bfa" : "#7c3aed",
        },
        itemStyle: { color: isDark ? "#a78bfa" : "#7c3aed" },
        data: cycleValues,
      });
    }

    return {
      backgroundColor: "transparent",
      tooltip: {
        trigger: "axis",
        backgroundColor: tooltipBg,
        borderColor: tooltipBorder,
        borderWidth: 1,
        textStyle: { color: tooltipText, fontSize: 12 },
        formatter: (params: unknown) => {
          const list = Array.isArray(params) ? params : [params];
          const idx = (list[0] as { dataIndex?: number })?.dataIndex ?? 0;
          const pt = history[idx];
          if (!pt) return "";
          const wearPct = Math.max(0, 100 - pt.health_percent);
          const healthColor =
            pt.health_percent >= 85
              ? "#34d399"
              : pt.health_percent >= 70
                ? "#fbbf24"
                : "#fb7185";
          const rows = [
            `<div style="font-weight:600;margin-bottom:6px;font-family:monospace;">${pt.date}</div>`,
            `<div style="display:flex;justify-content:space-between;gap:18px;"><span>健康度</span><span style="font-family:monospace;font-weight:700;color:${healthColor};">${pt.health_percent.toFixed(1)}% (损耗 ${wearPct.toFixed(1)}%)</span></div>`,
            `<div style="display:flex;justify-content:space-between;gap:18px;margin-top:2px;"><span>满充容量</span><span style="font-family:monospace;font-weight:600;">${pt.full_charge_mwh.toLocaleString()} mWh</span></div>`,
            `<div style="display:flex;justify-content:space-between;gap:18px;margin-top:2px;"><span>设计容量</span><span style="font-family:monospace;color:${axisLabelColor};">${pt.design_capacity_mwh.toLocaleString()} mWh</span></div>`,
          ];
          if (pt.cycle_count > 0) {
            rows.push(
              `<div style="display:flex;justify-content:space-between;gap:18px;margin-top:2px;"><span>循环次数</span><span style="font-family:monospace;font-weight:600;color:#a78bfa;">${pt.cycle_count} 次</span></div>`
            );
          }
          return rows.join("");
        },
      },
      legend: {
        top: 0,
        right: 0,
        itemWidth: 12,
        itemHeight: 8,
        textStyle: { color: axisLabelColor, fontSize: 12 },
      },
      grid: {
        top: 38,
        left: 14,
        right: hasCycles ? 16 : 14,
        bottom: 54,
        containLabel: true,
      },
      xAxis: {
        type: "category",
        boundaryGap: false,
        data: dates,
        axisLine: { lineStyle: { color: splitLineColor } },
        axisTick: { show: false },
        axisLabel: {
          color: axisLabelColor,
          fontSize: 11,
          fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
        },
      },
      yAxis: [
        {
          type: "value",
          name: "容量 (mWh)",
          min: yMin,
          max: yMax,
          nameTextStyle: { color: axisLabelColor, fontSize: 11, padding: [0, 0, 0, 14] },
          splitLine: { lineStyle: { color: splitLineColor, type: "dashed" } },
          axisLabel: {
            color: axisLabelColor,
            fontSize: 11,
            fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
            formatter: (val: number) =>
              val >= 1000 ? `${(val / 1000).toFixed(0)}k` : String(val),
          },
        },
        ...(hasCycles
          ? [
              {
                type: "value" as const,
                name: "循环 (次)",
                nameTextStyle: { color: axisLabelColor, fontSize: 11 },
                splitLine: { show: false },
                axisLabel: {
                  color: axisLabelColor,
                  fontSize: 11,
                  fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                },
              },
            ]
          : []),
      ],
      dataZoom: [
        {
          type: "inside",
          start: 0,
          end: 100,
        },
        {
          type: "slider",
          height: 22,
          bottom: 8,
          borderColor: splitLineColor,
          backgroundColor: isDark
            ? "rgba(24, 24, 27, 0.7)"
            : "rgba(244, 244, 245, 0.8)",
          fillerColor: isDark
            ? "rgba(52, 211, 153, 0.16)"
            : "rgba(16, 185, 129, 0.14)",
          handleStyle: {
            color: isDark ? "#34d399" : "#059669",
            borderColor: isDark ? "#065f46" : "#047857",
          },
          textStyle: {
            color: axisLabelColor,
            fontSize: 10,
            fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
          },
        },
      ],
      series,
    };
  }, [report, isDark]);

  // 近 7 天电量与电源状态统计
  const usageSummary = useMemo(() => {
    const usage = report?.recent_usage ?? [];
    let acCount = 0;
    let dcCount = 0;
    let suspendCount = 0;
    for (const pt of usage) {
      const k = getUsageStateKind(pt);
      if (k === "ac") acCount += 1;
      else if (k === "dc") dcCount += 1;
      else suspendCount += 1;
    }
    return { total: usage.length, acCount, dcCount, suspendCount };
  }, [report]);

  // 近 7 天电量与电源状态变化曲线 ECharts Option
  const recentUsageChartOption = useMemo<echarts.EChartsOption>(() => {
    const usage = report?.recent_usage ?? [];
    const labels = usage.map((p) => formatShortDateTime(p.timestamp));

    const acPoints = usage.map((p) =>
      getUsageStateKind(p) === "ac" ? Number(p.percent.toFixed(1)) : null
    );
    const dcPoints = usage.map((p) =>
      getUsageStateKind(p) === "dc" ? Number(p.percent.toFixed(1)) : null
    );
    const suspendPoints = usage.map((p) =>
      getUsageStateKind(p) === "suspend" ? Number(p.percent.toFixed(1)) : null
    );
    const allPercents = usage.map((p) => Number(p.percent.toFixed(1)));

    // 构造 markArea 区分睡眠 / 插电 / 电池时段
    const markAreaData: Array<[{ xAxis: number; itemStyle: { color: string } }, { xAxis: number }]> =
      [];
    if (usage.length > 1) {
      let segStart = 0;
      let segKind = getUsageStateKind(usage[0]);
      const colorMap = {
        ac: isDark ? "rgba(16, 185, 129, 0.08)" : "rgba(16, 185, 129, 0.09)",
        dc: isDark ? "rgba(245, 158, 11, 0.08)" : "rgba(245, 158, 11, 0.09)",
        suspend: isDark
          ? "rgba(99, 102, 241, 0.12)"
          : "rgba(99, 102, 241, 0.10)",
      };
      for (let i = 1; i <= usage.length; i += 1) {
        const nextKind =
          i < usage.length ? getUsageStateKind(usage[i]) : null;
        if (nextKind !== segKind) {
          const endIdx = Math.min(i, usage.length - 1);
          if (endIdx > segStart) {
            markAreaData.push([
              { xAxis: segStart, itemStyle: { color: colorMap[segKind] } },
              { xAxis: endIdx },
            ]);
          }
          if (nextKind) {
            segStart = i;
            segKind = nextKind;
          }
        }
      }
    }

    const axisLabelColor = isDark ? "#a1a1aa" : "#52525b";
    const splitLineColor = isDark
      ? "rgba(63, 63, 70, 0.45)"
      : "rgba(228, 228, 231, 0.9)";
    const tooltipBg = isDark ? "#18181b" : "#ffffff";
    const tooltipBorder = isDark ? "#27272a" : "#e4e4e7";
    const tooltipText = isDark ? "#f4f4f5" : "#18181b";

    return {
      backgroundColor: "transparent",
      tooltip: {
        trigger: "axis",
        backgroundColor: tooltipBg,
        borderColor: tooltipBorder,
        borderWidth: 1,
        textStyle: { color: tooltipText, fontSize: 12 },
        formatter: (params: unknown) => {
          const list = Array.isArray(params) ? params : [params];
          const idx = (list[0] as { dataIndex?: number })?.dataIndex ?? 0;
          const pt = usage[idx];
          if (!pt) return "";
          const kind = getUsageStateKind(pt);
          const tagColor =
            kind === "ac"
              ? "#34d399"
              : kind === "dc"
                ? "#fbbf24"
                : "#818cf8";
          const rows = [
            `<div style="font-weight:600;margin-bottom:4px;font-family:monospace;">${formatFullDateTime(pt.timestamp)}</div>`,
            `<div style="margin-bottom:6px;font-size:11px;font-weight:600;color:${tagColor};">● ${getUsageStateLabel(pt)}</div>`,
            `<div style="display:flex;justify-content:space-between;gap:18px;"><span>当前电量</span><span style="font-family:monospace;font-weight:700;">${pt.percent.toFixed(1)}%</span></div>`,
            `<div style="display:flex;justify-content:space-between;gap:18px;margin-top:2px;"><span>剩余 / 满充</span><span style="font-family:monospace;">${pt.charge_mwh.toLocaleString()} / ${pt.full_charge_mwh.toLocaleString()} mWh</span></div>`,
          ];
          if (pt.duration_secs > 0) {
            rows.push(
              `<div style="display:flex;justify-content:space-between;gap:18px;margin-top:2px;"><span>持续时长</span><span style="font-family:monospace;">${formatUsageDuration(pt.duration_secs)}</span></div>`
            );
          }
          if (pt.discharge_mwh > 0) {
            rows.push(
              `<div style="display:flex;justify-content:space-between;gap:18px;margin-top:2px;"><span>时段耗电</span><span style="font-family:monospace;color:#fbbf24;">-${pt.discharge_mwh.toLocaleString()} mWh</span></div>`
            );
          }
          return rows.join("");
        },
      },
      legend: {
        top: 0,
        right: 0,
        itemWidth: 10,
        itemHeight: 10,
        data: ["插电 AC", "电池 DC", "睡眠 Suspend"],
        textStyle: { color: axisLabelColor, fontSize: 12 },
      },
      grid: {
        top: 38,
        left: 12,
        right: 14,
        bottom: 14,
        containLabel: true,
      },
      xAxis: {
        type: "category",
        boundaryGap: false,
        data: labels,
        axisLine: { lineStyle: { color: splitLineColor } },
        axisTick: { show: false },
        axisLabel: {
          color: axisLabelColor,
          fontSize: 11,
          fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
        },
      },
      yAxis: {
        type: "value",
        name: "电量 (%)",
        min: 0,
        max: 100,
        nameTextStyle: { color: axisLabelColor, fontSize: 11, padding: [0, 0, 0, 12] },
        splitLine: { lineStyle: { color: splitLineColor, type: "dashed" } },
        axisLabel: {
          color: axisLabelColor,
          fontSize: 11,
          fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
          formatter: "{value}%",
        },
      },
      series: [
        {
          name: "电量轨迹",
          type: "line",
          smooth: 0.15,
          showSymbol: false,
          lineStyle: {
            width: 2,
            color: isDark ? "rgba(228, 228, 231, 0.72)" : "rgba(63, 63, 70, 0.65)",
          },
          markArea: {
            silent: true,
            data: markAreaData,
          },
          data: allPercents,
        },
        {
          name: "插电 AC",
          type: "scatter",
          symbolSize: 6,
          itemStyle: { color: isDark ? "#34d399" : "#059669" },
          data: acPoints,
        },
        {
          name: "电池 DC",
          type: "scatter",
          symbolSize: 6,
          itemStyle: { color: isDark ? "#fbbf24" : "#d97706" },
          data: dcPoints,
        },
        {
          name: "睡眠 Suspend",
          type: "scatter",
          symbolSize: 6,
          itemStyle: { color: isDark ? "#818cf8" : "#4f46e5" },
          data: suspendPoints,
        },
      ],
    };
  }, [report, isDark]);

  // 语义化样式
  const ui = {
    card: isDark
      ? "bg-zinc-900/75 border border-zinc-800/80"
      : "bg-white border border-zinc-200/90 shadow-xs",
    subCard: isDark
      ? "bg-zinc-950/60 border border-zinc-800/70"
      : "bg-zinc-50/90 border border-zinc-200/80",
    title: isDark ? "text-zinc-100" : "text-zinc-900",
    text: isDark ? "text-zinc-300" : "text-zinc-700",
    muted: isDark ? "text-zinc-400" : "text-zinc-500",
    faint: isDark ? "text-zinc-500" : "text-zinc-400",
    divider: isDark ? "border-zinc-800/80" : "border-zinc-200/80",
    btnPrimary: isDark
      ? "bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/35"
      : "bg-emerald-600 hover:bg-emerald-700 text-white border border-emerald-600",
  };

  const healthPercent = activeBattery?.health_percent ?? 0;
  const wearPercent = Math.max(0, 100 - healthPercent);
  const lostMwh = activeBattery
    ? Math.max(
        0,
        activeBattery.design_capacity_mwh - activeBattery.full_charge_mwh
      )
    : 0;
  const healthBadge = getHealthBadge(healthPercent, isDark);

  const historySpan = useMemo(() => {
    const h = report?.history ?? [];
    if (h.length === 0) return null;
    return {
      first: h[0].date,
      last: h[h.length - 1].date,
      count: h.length,
    };
  }, [report]);

  return (
    <div className="space-y-5 pb-6">
      {/* 顶部设备与操作栏（与顶栏标题保持清爽不重复） */}
      <div className={`flex flex-wrap items-center justify-between gap-3 rounded-xl p-4 ${ui.card}`}>
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            {report && (
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                  report.connected_standby
                    ? isDark
                      ? "bg-indigo-500/15 text-indigo-300 border-indigo-500/30"
                      : "bg-indigo-50 text-indigo-700 border-indigo-200"
                    : isDark
                      ? "bg-sky-500/15 text-sky-300 border-sky-500/30"
                      : "bg-sky-50 text-sky-700 border-sky-200"
                }`}
              >
                {report.connected_standby
                  ? "支持 Modern Standby (S0ix)"
                  : "传统待机平台 (S3)"}
              </span>
            )}
          </div>
          <div className={`flex flex-wrap items-center gap-3 text-xs ${ui.muted}`}>
            {report ? (
              <>
                <span className="inline-flex items-center gap-1">
                  <Laptop className="h-3.5 w-3.5" />
                  <span className={`font-medium ${ui.text}`}>
                    {[report.manufacturer, report.product_name]
                      .filter(Boolean)
                      .join(" ") || report.computer_name}
                  </span>
                </span>
                {report.bios_version && (
                  <>
                    <span className={ui.faint}>|</span>
                    <span className="inline-flex items-center gap-1 font-mono">
                      <Cpu className="h-3.5 w-3.5" />
                      BIOS {report.bios_version}
                    </span>
                  </>
                )}
                {report.generated_at && (
                  <>
                    <span className={ui.faint}>|</span>
                    <span className="font-mono">
                      报告时间：{formatFullDateTime(report.generated_at)}
                    </span>
                  </>
                )}
              </>
            ) : (
              <span>正在通过 powercfg /batteryreport 采集完整电池档案...</span>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => void loadReport(true)}
          disabled={refreshing || loading}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 ${ui.btnPrimary}`}
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
          />
          {refreshing ? "重新采集中..." : "刷新电池报告"}
        </button>
      </div>

      {/* 错误提示 */}
      {error && (
        <div
          className={`flex items-start gap-3 rounded-xl border px-4 py-3 text-sm ${
            isDark
              ? "bg-rose-500/10 border-rose-500/30 text-rose-300"
              : "bg-rose-50 border-rose-200 text-rose-700"
          }`}
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <p className="font-medium">无法读取系统电池报告</p>
            <p className="mt-0.5 text-xs opacity-90">{error}</p>
          </div>
        </div>
      )}

      {/* 初次加载骨架屏 */}
      {loading && !report ? (
        <div className="space-y-5 animate-pulse">
          <div
            className={`h-52 rounded-xl ${isDark ? "bg-zinc-900/70" : "bg-zinc-200/70"}`}
          />
          <div
            className={`h-80 rounded-xl ${isDark ? "bg-zinc-900/70" : "bg-zinc-200/70"}`}
          />
          <div
            className={`h-72 rounded-xl ${isDark ? "bg-zinc-900/70" : "bg-zinc-200/70"}`}
          />
        </div>
      ) : (
        <>
          {/* 电池硬件档案卡 */}
          {activeBattery ? (
            <div className={`rounded-xl p-5 ${ui.card}`}>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <HeartPulse
                    className={`h-4 w-4 ${isDark ? "text-emerald-400" : "text-emerald-600"}`}
                  />
                  <h2 className={`text-sm font-semibold ${ui.title}`}>
                    电池硬件档案
                  </h2>
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${healthBadge.badgeCls}`}
                  >
                    {healthBadge.label}
                  </span>
                </div>

                {/* 多电池切换器 */}
                {report && report.batteries.length > 1 && (
                  <div
                    className={`inline-flex rounded-lg p-0.5 text-xs ${
                      isDark
                        ? "bg-zinc-950 border border-zinc-800"
                        : "bg-zinc-100 border border-zinc-200"
                    }`}
                  >
                    {report.batteries.map((bat, idx) => (
                      <button
                        key={`${bat.id}-${idx}`}
                        type="button"
                        onClick={() => setSelectedBatteryIdx(idx)}
                        className={`rounded-md px-2.5 py-1 font-mono text-xs transition-colors cursor-pointer ${
                          selectedBatteryIdx === idx
                            ? isDark
                              ? "bg-zinc-800 text-zinc-100"
                              : "bg-white text-zinc-900 shadow-xs"
                            : ui.muted
                        }`}
                      >
                        电池 #{idx + 1} ({bat.id})
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                {/* 左侧：健康度核心指标 + 容量对比条 */}
                <div className="space-y-4 lg:col-span-5">
                  <div className="flex items-baseline justify-between gap-4">
                    <div>
                      <div className={`text-xs ${ui.muted}`}>电池健康度</div>
                      <div className="mt-1 flex items-baseline gap-1.5">
                        <span
                          className={`font-mono text-4xl font-bold tracking-tight tabular-nums ${healthBadge.textCls}`}
                        >
                          {healthPercent.toFixed(1)}
                        </span>
                        <span className={`font-mono text-lg ${ui.muted}`}>%</span>
                      </div>
                    </div>

                    <div className="text-right">
                      <div className={`text-xs ${ui.muted}`}>累计损耗率</div>
                      <div
                        className={`mt-1 flex items-center justify-end gap-1 font-mono text-lg font-semibold tabular-nums ${ui.title}`}
                      >
                        <TrendingDown
                          className={`h-4 w-4 ${isDark ? "text-amber-400" : "text-amber-600"}`}
                        />
                        {wearPercent.toFixed(1)}%
                      </div>
                      <div
                        className={`font-mono text-[11px] tabular-nums ${ui.muted}`}
                      >
                        已损耗 {lostMwh.toLocaleString()} mWh
                      </div>
                    </div>
                  </div>

                  {/* 设计容量 vs 当前满充容量对比条 */}
                  <div className={`rounded-lg p-3.5 ${ui.subCard}`}>
                    <div className="mb-2 flex items-center justify-between text-xs">
                      <span className={ui.muted}>当前满充 / 设计容量</span>
                      <span
                        className={`font-mono font-semibold tabular-nums ${ui.title}`}
                      >
                        {activeBattery.full_charge_mwh.toLocaleString()} /{" "}
                        {activeBattery.design_capacity_mwh.toLocaleString()} mWh
                      </span>
                    </div>
                    <div
                      className={`h-2.5 w-full overflow-hidden rounded-full ${
                        isDark ? "bg-zinc-800" : "bg-zinc-200"
                      }`}
                    >
                      <div
                        className={`h-full rounded-full transition-all ${healthBadge.barCls}`}
                        style={{
                          width: `${Math.max(0, Math.min(100, healthPercent))}%`,
                        }}
                      />
                    </div>
                    <div
                      className={`mt-2 flex items-center justify-between text-[11px] ${ui.muted}`}
                    >
                      <span>0 mWh</span>
                      <span className="font-mono tabular-nums">
                        设计基准 {activeBattery.design_capacity_mwh.toLocaleString()} mWh
                      </span>
                    </div>
                  </div>
                </div>

                {/* 右侧：硬件规格 + 续航估算对比 */}
                <div className="flex flex-col justify-between gap-3.5 lg:col-span-7">
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                    <SpecCell
                      label="电池型号 (ID)"
                      value={activeBattery.id || "--"}
                      mono
                      isDark={isDark}
                    />
                    <SpecCell
                      label="制造商"
                      value={activeBattery.manufacturer || "--"}
                      isDark={isDark}
                    />
                    <SpecCell
                      label="化学类型"
                      value={activeBattery.chemistry || "--"}
                      mono
                      isDark={isDark}
                    />
                    <SpecCell
                      label="充放电循环"
                      value={
                        activeBattery.cycle_count > 0
                          ? `${activeBattery.cycle_count} 次`
                          : "未上报"
                      }
                      icon={<Repeat className="h-3.5 w-3.5 text-violet-400" />}
                      mono
                      isDark={isDark}
                    />
                    <SpecCell
                      label="序列号"
                      value={activeBattery.serial_number || "--"}
                      mono
                      isDark={isDark}
                    />
                    <SpecCell
                      label="计算机名"
                      value={report?.computer_name || "--"}
                      mono
                      isDark={isDark}
                    />
                  </div>

                  {/* 续航估算对比条 */}
                  <div
                    className={`grid grid-cols-1 gap-2.5 rounded-lg p-3 sm:grid-cols-2 ${ui.subCard}`}
                  >
                    <div className="flex items-center gap-3">
                      <div
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                          isDark
                            ? "bg-emerald-500/15 text-emerald-400"
                            : "bg-emerald-100 text-emerald-700"
                        }`}
                      >
                        <BatteryCharging className="h-4 w-4" />
                      </div>
                      <div>
                        <div className={`text-[11px] ${ui.muted}`}>
                          当前满充预估续航
                        </div>
                        <div
                          className={`font-mono text-sm font-semibold tabular-nums ${ui.title}`}
                        >
                          {formatRuntime(report?.full_charge_runtime_secs)}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-3">
                      <div
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                          isDark
                            ? "bg-zinc-800 text-zinc-400"
                            : "bg-zinc-200/80 text-zinc-600"
                        }`}
                      >
                        <Clock className="h-4 w-4" />
                      </div>
                      <div>
                        <div className={`text-[11px] ${ui.muted}`}>
                          出厂设计预估续航
                        </div>
                        <div
                          className={`font-mono text-sm font-semibold tabular-nums ${ui.text}`}
                        >
                          {formatRuntime(report?.design_runtime_secs)}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div
              className={`flex flex-col items-center justify-center rounded-xl border border-dashed py-12 text-center ${ui.card} ${ui.muted}`}
            >
              <HardDrive className="mb-2 h-8 w-8 opacity-40" />
              <p className="text-sm font-medium">未检测到内置电池硬件档案</p>
              <p className="mt-1 text-xs opacity-80">
                当前设备可能是台式机，或系统未返回有效的电池硬件信息
              </p>
            </div>
          )}

          {/* 核心图表 1：全量历史容量衰减曲线 */}
          <div className={`rounded-xl p-4 ${ui.card}`}>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className={`text-sm font-semibold ${ui.title}`}>
                  全量历史容量衰减曲线
                </h2>
                <p className={`mt-0.5 text-xs ${ui.muted}`}>
                  支持鼠标滚轮与底部滑块缩放，悬浮查看精确日期、健康度百分比与循环次数
                </p>
              </div>
              {historySpan && (
                <span
                  className={`rounded-full px-2.5 py-0.5 font-mono text-[11px] tabular-nums ${
                    isDark
                      ? "bg-zinc-800 text-zinc-300"
                      : "bg-zinc-100 text-zinc-600"
                  }`}
                >
                  {historySpan.first} ~ {historySpan.last} · 共{" "}
                  {historySpan.count} 个采样点
                </span>
              )}
            </div>

            {report && report.history.length > 0 ? (
              <EChartBox option={historyChartOption} height={310} theme={theme} />
            ) : (
              <div
                className={`flex h-56 flex-col items-center justify-center rounded-lg border border-dashed text-center ${ui.divider} ${ui.muted}`}
              >
                <Activity className="mb-2 h-7 w-7 opacity-40" />
                <p className="text-sm font-medium">暂无历史容量衰减记录</p>
              </div>
            )}
          </div>

          {/* 核心图表 2：近 7 天电量与电源状态变化曲线 */}
          <div className={`rounded-xl p-4 ${ui.card}`}>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className={`text-sm font-semibold ${ui.title}`}>
                  近 7 天电量与电源状态变化曲线
                </h2>
                <p className={`mt-0.5 text-xs ${ui.muted}`}>
                  背景色块与散点颜色区分插电 (AC)、电池供电 (DC) 与睡眠待机 (Suspend) 状态
                </p>
              </div>

              {usageSummary.total > 0 && (
                <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums">
                  <span
                    className={`rounded-md px-2 py-0.5 ${
                      isDark
                        ? "bg-emerald-500/15 text-emerald-300"
                        : "bg-emerald-50 text-emerald-700"
                    }`}
                  >
                    AC 插电 {usageSummary.acCount}
                  </span>
                  <span
                    className={`rounded-md px-2 py-0.5 ${
                      isDark
                        ? "bg-amber-500/15 text-amber-300"
                        : "bg-amber-50 text-amber-700"
                    }`}
                  >
                    DC 电池 {usageSummary.dcCount}
                  </span>
                  <span
                    className={`rounded-md px-2 py-0.5 ${
                      isDark
                        ? "bg-indigo-500/15 text-indigo-300"
                        : "bg-indigo-50 text-indigo-700"
                    }`}
                  >
                    睡眠 {usageSummary.suspendCount}
                  </span>
                </div>
              )}
            </div>

            {report && report.recent_usage.length > 0 ? (
              <EChartBox
                option={recentUsageChartOption}
                height={270}
                theme={theme}
              />
            ) : (
              <div
                className={`flex h-52 flex-col items-center justify-center rounded-lg border border-dashed text-center ${ui.divider} ${ui.muted}`}
              >
                <Activity className="mb-2 h-7 w-7 opacity-40" />
                <p className="text-sm font-medium">暂无近期电量使用记录</p>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/* ---------------- 子组件：电池硬件参数格 ---------------- */

function SpecCell({
  label,
  value,
  mono = false,
  icon,
  isDark,
}: {
  label: string;
  value: string;
  mono?: boolean;
  icon?: React.ReactNode;
  isDark: boolean;
}) {
  return (
    <div
      className={`rounded-lg border px-3 py-2.5 ${
        isDark
          ? "bg-zinc-950/60 border-zinc-800/70"
          : "bg-zinc-50/90 border-zinc-200/80"
      }`}
    >
      <div
        className={`text-[11px] ${isDark ? "text-zinc-400" : "text-zinc-500"}`}
      >
        {label}
      </div>
      <div
        className={`mt-1 flex items-center gap-1.5 truncate text-xs font-semibold ${
          mono ? "font-mono tabular-nums" : ""
        } ${isDark ? "text-zinc-100" : "text-zinc-900"}`}
        title={value}
      >
        {icon}
        <span className="truncate">{value}</span>
      </div>
    </div>
  );
}
