import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type * as echarts from "echarts";
import { RefreshCw } from "lucide-react";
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
  if (
    secs === null ||
    secs === undefined ||
    !Number.isFinite(secs) ||
    secs <= 0
  ) {
    return "--";
  }
  const totalMinutes = Math.round(secs / 60);
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours > 0 && mins > 0) return `${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h`;
  return `${mins}m`;
}

function formatShortDateTime(raw: string): string {
  if (!raw) return "--";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw.replace("T", " ").slice(5, 16);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  return `${mm}-${dd} ${hh}:${mi}`;
}

function formatFullDateTime(raw: string): string {
  if (!raw) return "--";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw.replace("T", " ").slice(0, 19);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}`;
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
  if (kind === "suspend") return point.ac ? "睡眠 (插电)" : "睡眠 (电池)";
  return kind === "ac" ? "插电使用 (AC)" : "电池供电 (DC)";
}

export default function BatteryHealthPage({ theme }: BatteryHealthPageProps) {
  const isDark = theme === "dark";

  const [report, setReport] = useState<BatteryReportData | null>(null);
  const [selectedBatteryIdx, setSelectedBatteryIdx] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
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

  const healthPercent = activeBattery?.health_percent ?? 0;
  const wearPercent = Math.max(0, 100 - healthPercent);
  const lostMwh = activeBattery
    ? Math.max(
        0,
        activeBattery.design_capacity_mwh - activeBattery.full_charge_mwh,
      )
    : 0;
  const healthColor =
    healthPercent >= 85
      ? "var(--sem-green)"
      : healthPercent >= 70
        ? "var(--sem-amber)"
        : "var(--sem-rose)";

  const historyChartOption = useMemo<echarts.EChartsOption>(() => {
    const history = report?.history ?? [];
    const dates = history.map((p) => p.date);
    const designValues = history.map((p) => p.design_capacity_mwh);
    const fullChargeValues = history.map((p) => p.full_charge_mwh);
    const cycleValues = history.map((p) =>
      p.cycle_count > 0 ? p.cycle_count : null,
    );
    const hasCycles = history.some((p) => p.cycle_count > 0);

    const allCaps = [
      ...designValues.filter((v) => v > 0),
      ...fullChargeValues.filter((v) => v > 0),
    ];
    const minCap = allCaps.length > 0 ? Math.min(...allCaps) : 0;
    const maxCap = allCaps.length > 0 ? Math.max(...allCaps) : 100000;
    // 按 5000 mWh 整步长对齐，彻底避免顶部 85k / 87k 刻度重叠挤压
    const step = maxCap - minCap > 40000 ? 10000 : 5000;
    const yMin = Math.max(0, Math.floor((minCap * 0.92) / step) * step);
    const yMax = Math.ceil((maxCap * 1.04) / step) * step;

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

    const series: echarts.SeriesOption[] = [
      {
        name: "设计容量",
        type: "line",
        symbol: "none",
        lineStyle: { width: 1.2, type: "dashed", color: axisColor },
        itemStyle: { color: axisColor },
        data: designValues,
      },
      {
        name: "满充容量",
        type: "line",
        smooth: 0.15,
        showSymbol: history.length <= 24,
        symbolSize: 4,
        lineStyle: { width: 1.8, color: isDark ? "#3ecf8e" : "#0f8a5f" },
        itemStyle: { color: isDark ? "#3ecf8e" : "#0f8a5f" },
        areaStyle: {
          color: {
            type: "linear",
            x: 0,
            y: 0,
            x2: 0,
            y2: 1,
            colorStops: [
              { offset: 0, color: "rgba(62, 207, 142, 0.14)" },
              { offset: 1, color: "rgba(62, 207, 142, 0.0)" },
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
        smooth: 0.15,
        connectNulls: true,
        showSymbol: false,
        lineStyle: { width: 1.4, color: isDark ? "#8b7cf6" : "#6855d6" },
        itemStyle: { color: isDark ? "#8b7cf6" : "#6855d6" },
        data: cycleValues,
      });
    }

    return {
      animationDuration: 220,
      tooltip: {
        trigger: "axis",
        backgroundColor: tooltipBg,
        borderColor: tooltipBorder,
        borderWidth: 1,
        textStyle: { color: tooltipText, fontSize: 12.5, fontFamily: uiFont },
        formatter: (params: unknown) => {
          const list = Array.isArray(params) ? params : [params];
          const pt = history[(list[0] as { dataIndex?: number })?.dataIndex ?? 0];
          if (!pt) return "";
          return `
            <div style="font-family:${uiFont};font-variant-numeric:tabular-nums;font-size:12.5px;line-height:1.6;">
              <div style="color:${axisColor};font-size:12px;margin-bottom:2px;">${pt.date}</div>
              <div>健康度 <b>${pt.health_percent.toFixed(1)}%</b></div>
              <div>满充 <b>${pt.full_charge_mwh.toLocaleString()}</b> / 设计 ${pt.design_capacity_mwh.toLocaleString()} mWh</div>
              ${pt.cycle_count > 0 ? `<div>循环 <b>${pt.cycle_count} 次</b></div>` : ""}
            </div>
          `;
        },
      },
      legend: {
        top: 2,
        right: 8,
        itemWidth: 10,
        itemHeight: 6,
        textStyle: { color: axisColor, fontSize: 12, fontFamily: uiFont },
      },
      grid: { top: 30, left: 50, right: hasCycles ? 50 : 24, bottom: 50 },
      xAxis: {
        type: "category",
        boundaryGap: false,
        data: dates,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: {
          color: axisColor,
          fontSize: 11.5,
          fontFamily: uiFont,
          hideOverlap: true,
        },
      },
      yAxis: [
        {
          type: "value",
          min: yMin,
          max: yMax,
          interval: step,
          splitLine: { lineStyle: { color: gridColor } },
          axisLabel: {
            color: axisColor,
            fontSize: 11.5,
            fontFamily: uiFont,
            formatter: (v: number) =>
              v >= 1000 ? `${(v / 1000).toFixed(0)}k` : String(v),
          },
        },
        ...(hasCycles
          ? [
              {
                type: "value" as const,
                splitNumber: 4,
                splitLine: { show: false },
                axisLabel: {
                  color: axisColor,
                  fontSize: 11.5,
                  fontFamily: uiFont,
                },
              },
            ]
          : []),
      ],
      dataZoom: [
        { type: "inside", start: 0, end: 100 },
        {
          type: "slider",
          height: 18,
          bottom: 6,
          borderColor: gridColor,
          backgroundColor: isDark
            ? "rgba(255,255,255,0.02)"
            : "rgba(0,0,0,0.02)",
          fillerColor: isDark
            ? "rgba(76, 194, 255, 0.14)"
            : "rgba(0, 103, 192, 0.12)",
          handleStyle: {
            color: isDark ? "#4cc2ff" : "#0067c0",
            borderWidth: 0,
          },
          textStyle: { color: axisColor, fontSize: 11, fontFamily: uiFont },
        },
      ],
      series,
    };
  }, [report, isDark]);

  const recentUsageChartOption = useMemo<echarts.EChartsOption>(() => {
    const usage = report?.recent_usage ?? [];
    const labels = usage.map((p) => formatShortDateTime(p.timestamp));
    const allPercents = usage.map((p) => Number(p.percent.toFixed(1)));
    const acPoints = usage.map((p) =>
      getUsageStateKind(p) === "ac" ? Number(p.percent.toFixed(1)) : null,
    );
    const dcPoints = usage.map((p) =>
      getUsageStateKind(p) === "dc" ? Number(p.percent.toFixed(1)) : null,
    );
    const suspendPoints = usage.map((p) =>
      getUsageStateKind(p) === "suspend" ? Number(p.percent.toFixed(1)) : null,
    );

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

    return {
      animationDuration: 220,
      tooltip: {
        trigger: "axis",
        backgroundColor: tooltipBg,
        borderColor: tooltipBorder,
        borderWidth: 1,
        textStyle: { color: tooltipText, fontSize: 12.5, fontFamily: uiFont },
        formatter: (params: unknown) => {
          const list = Array.isArray(params) ? params : [params];
          const pt = usage[(list[0] as { dataIndex?: number })?.dataIndex ?? 0];
          if (!pt) return "";
          return `
            <div style="font-family:${uiFont};font-variant-numeric:tabular-nums;font-size:12.5px;line-height:1.6;">
              <div style="color:${axisColor};font-size:12px;margin-bottom:2px;">${formatFullDateTime(pt.timestamp)}</div>
              <div>${getUsageStateLabel(pt)} · <b>${pt.percent.toFixed(1)}%</b></div>
              <div>容量 ${pt.charge_mwh.toLocaleString()} / ${pt.full_charge_mwh.toLocaleString()} mWh</div>
            </div>
          `;
        },
      },
      legend: {
        top: 2,
        right: 8,
        itemWidth: 8,
        itemHeight: 8,
        data: ["插电 AC", "电池 DC", "睡眠 Suspend"],
        textStyle: { color: axisColor, fontSize: 12, fontFamily: uiFont },
      },
      grid: { top: 30, left: 48, right: 24, bottom: 26 },
      xAxis: {
        type: "category",
        boundaryGap: false,
        data: labels,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: {
          color: axisColor,
          fontSize: 11.5,
          fontFamily: uiFont,
          hideOverlap: true,
        },
      },
      yAxis: {
        type: "value",
        min: 0,
        max: 100,
        interval: 25,
        splitLine: { lineStyle: { color: gridColor } },
        axisLabel: {
          color: axisColor,
          fontSize: 11.5,
          fontFamily: uiFont,
          formatter: "{value}%",
        },
      },
      series: [
        {
          name: "电量轨迹",
          type: "line",
          smooth: 0.12,
          showSymbol: false,
          lineStyle: {
            width: 1.5,
            color: isDark ? "rgba(237,237,239,0.55)" : "rgba(26,26,29,0.5)",
          },
          data: allPercents,
        },
        {
          name: "插电 AC",
          type: "scatter",
          symbolSize: 5,
          itemStyle: { color: isDark ? "#3ecf8e" : "#0f8a5f" },
          data: acPoints,
        },
        {
          name: "电池 DC",
          type: "scatter",
          symbolSize: 5,
          itemStyle: { color: isDark ? "#e5a93c" : "#b87300" },
          data: dcPoints,
        },
        {
          name: "睡眠 Suspend",
          type: "scatter",
          symbolSize: 5,
          itemStyle: { color: isDark ? "#4cc2ff" : "#0067c0" },
          data: suspendPoints,
        },
      ],
    };
  }, [report, isDark]);

  const historySpan = useMemo(() => {
    const h = report?.history ?? [];
    if (h.length === 0) return null;
    return { first: h[0].date, last: h[h.length - 1].date, count: h.length };
  }, [report]);

  return (
    <div className="flex min-h-full flex-col">
      {/* 顶部紧凑控制条 */}
      <div
        className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-2"
        style={{ borderColor: "var(--border-hairline)" }}
      >
        <div className="flex flex-wrap items-center gap-3 text-[13px]">
          <span className="font-semibold text-[var(--text-primary)]">
            {report
              ? [report.manufacturer, report.product_name]
                  .filter(Boolean)
                  .join(" ") || report.computer_name
              : "正在读取电池报告..."}
          </span>
          {report?.bios_version && (
            <span className="font-code text-[12px] text-[var(--text-muted)]">
              BIOS {report.bios_version}
            </span>
          )}
          {report?.generated_at && (
            <span className="tnum hidden text-[12px] text-[var(--text-muted)] sm:inline">
              生成于 {formatFullDateTime(report.generated_at)}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {report && report.batteries.length > 1 && (
            <div className="slumber-segmented">
              {report.batteries.map((bat, idx) => (
                <button
                  key={`${bat.id}-${idx}`}
                  type="button"
                  data-active={selectedBatteryIdx === idx}
                  onClick={() => setSelectedBatteryIdx(idx)}
                  className="slumber-segmented-item font-code"
                >
                  #{idx + 1} {bat.id}
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={() => void loadReport(true)}
            disabled={refreshing || loading}
            className="slumber-btn"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
            />
            刷新报告
          </button>
        </div>
      </div>

      {error && (
        <div
          className="border-b px-4 py-2 text-[12.5px]"
          style={{
            borderColor: "var(--border-hairline)",
            backgroundColor: "var(--sem-rose-bg)",
            color: "var(--sem-rose)",
          }}
        >
          读取电池报告失败：{error}
        </div>
      )}

      {/* 顶部一体化 4 格 KPI 遥测带 */}
      <section
        className="grid shrink-0 grid-cols-2 border-b lg:grid-cols-4"
        style={{ borderColor: "var(--border-hairline)" }}
      >
        <div
          className="px-4 py-3.5"
          style={{ borderRight: "1px solid var(--border-hairline)" }}
        >
          <div className="text-[12px] font-medium text-[var(--text-secondary)]">
            电池健康度
          </div>
          <div className="mt-1.5 flex items-baseline gap-1">
            <span className="kpi-value" style={{ color: healthColor }}>
              {activeBattery ? healthPercent.toFixed(1) : "--"}
            </span>
            <span className="text-[13px] font-medium text-[var(--text-secondary)]">
              %
            </span>
          </div>
          <div className="tnum mt-2 text-[12px] text-[var(--text-muted)]">
            损耗 {wearPercent.toFixed(1)}% ({lostMwh.toLocaleString()} mWh)
          </div>
        </div>

        <div
          className="px-4 py-3.5"
          style={{ borderRight: "1px solid var(--border-hairline)" }}
        >
          <div className="text-[12px] font-medium text-[var(--text-secondary)]">
            满充 / 设计容量
          </div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span className="kpi-value text-[var(--text-primary)]">
              {activeBattery
                ? (activeBattery.full_charge_mwh / 1000).toFixed(1)
                : "--"}
            </span>
            <span className="tnum text-[13px] font-medium text-[var(--text-secondary)]">
              /{" "}
              {activeBattery
                ? `${(activeBattery.design_capacity_mwh / 1000).toFixed(1)} Wh`
                : "-- Wh"}
            </span>
          </div>
          <div className="tnum mt-2 text-[12px] text-[var(--text-muted)]">
            {activeBattery
              ? `${activeBattery.full_charge_mwh.toLocaleString()} / ${activeBattery.design_capacity_mwh.toLocaleString()} mWh`
              : "--"}
          </div>
        </div>

        <div
          className="px-4 py-3.5"
          style={{ borderRight: "1px solid var(--border-hairline)" }}
        >
          <div className="text-[12px] font-medium text-[var(--text-secondary)]">
            累计循环次数
          </div>
          <div className="mt-1.5 flex items-baseline gap-1">
            <span className="kpi-value text-[var(--text-primary)]">
              {activeBattery ? activeBattery.cycle_count : "--"}
            </span>
            <span className="text-[13px] font-medium text-[var(--text-secondary)]">
              次
            </span>
          </div>
          <div className="tnum mt-2 text-[12px] text-[var(--text-muted)]">
            {historySpan
              ? `${historySpan.count} 期 (${historySpan.first} ~ ${historySpan.last})`
              : "等待历史记录"}
          </div>
        </div>

        <div className="px-4 py-3.5">
          <div className="text-[12px] font-medium text-[var(--text-secondary)]">
            预估满充续航
          </div>
          <div className="kpi-value mt-1.5 text-[var(--text-primary)]">
            {formatRuntime(report?.full_charge_runtime_secs)}
          </div>
          <div className="tnum mt-2 text-[12px] text-[var(--text-muted)]">
            出厂设计预估 {formatRuntime(report?.design_runtime_secs)}
          </div>
        </div>
      </section>

      {/* 主体：左侧无边框硬件参数规格列 + 右侧双正交网格图表 */}
      <div className="flex flex-1 flex-col lg:flex-row">
        {/* 左侧硬件规格列 */}
        <aside
          className="w-full shrink-0 border-b p-4 lg:w-[260px] lg:border-r lg:border-b-0"
          style={{ borderColor: "var(--border-hairline)" }}
        >
          <div className="section-title">硬件档案</div>
          {activeBattery ? (
            <div className="mt-3.5 space-y-3 text-[13px]">
              <div className="flex justify-between gap-2">
                <span className="text-[var(--text-muted)]">电池型号</span>
                <span className="font-code font-medium text-[var(--text-primary)]">
                  {activeBattery.id || "--"}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--text-muted)]">制造商</span>
                <span className="font-code font-medium text-[var(--text-primary)]">
                  {activeBattery.manufacturer || "--"}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--text-muted)]">电芯化学</span>
                <span className="font-code font-medium text-[var(--text-primary)]">
                  {activeBattery.chemistry || "--"}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--text-muted)]">序列号</span>
                <span className="font-code font-medium text-[var(--text-primary)]">
                  {activeBattery.serial_number || "--"}
                </span>
              </div>

              <div
                className="space-y-2 border-t pt-3.5"
                style={{ borderColor: "var(--border-hairline)" }}
              >
                <div className="flex justify-between text-[12px] text-[var(--text-muted)]">
                  <span>有效容量保留</span>
                  <span className="tnum font-semibold text-[var(--text-primary)]">
                    {healthPercent.toFixed(1)}%
                  </span>
                </div>
                <div
                  className="h-1.5 w-full overflow-hidden rounded-full"
                  style={{ backgroundColor: "var(--bg-control)" }}
                >
                  <div
                    className="h-full"
                    style={{
                      width: `${Math.min(100, Math.max(0, healthPercent))}%`,
                      backgroundColor: healthColor,
                    }}
                  />
                </div>
              </div>
            </div>
          ) : (
            <div className="mt-3 text-[13px] text-[var(--text-muted)]">
              {loading ? "读取中..." : "未检测到电池硬件信息"}
            </div>
          )}
        </aside>

        {/* 右侧双图表区 */}
        <div className="flex min-w-0 flex-1 flex-col divide-y divide-[var(--border-hairline)]">
          <div className="p-4">
            <div className="mb-2.5 flex items-baseline justify-between">
              <h3 className="section-title">历年满充容量衰减与循环次数</h3>
              <span className="text-[12px] text-[var(--text-muted)]">
                滚轮或拖动下方滑块缩放区间
              </span>
            </div>
            <div
              className="rounded-[4px] border p-1"
              style={{
                borderColor: "var(--border-hairline)",
                backgroundColor: "var(--bg-surface)",
              }}
            >
              {(report?.history.length ?? 0) > 0 ? (
                <EChartBox
                  option={historyChartOption}
                  height={240}
                  theme={theme}
                />
              ) : (
                <div className="flex h-[240px] items-center justify-center text-[13px] text-[var(--text-muted)]">
                  {loading ? "正在解析历史衰减记录..." : "暂无历史容量记录"}
                </div>
              )}
            </div>
          </div>

          <div className="p-4">
            <div className="mb-2.5 flex items-baseline justify-between">
              <h3 className="section-title">
                近期电量与电源状态轨（AC / DC / Suspend）
              </h3>
              <span className="tnum text-[12px] text-[var(--text-muted)]">
                共 {report?.recent_usage.length ?? 0} 个采样段
              </span>
            </div>
            <div
              className="rounded-[4px] border p-1"
              style={{
                borderColor: "var(--border-hairline)",
                backgroundColor: "var(--bg-surface)",
              }}
            >
              {(report?.recent_usage.length ?? 0) > 0 ? (
                <EChartBox
                  option={recentUsageChartOption}
                  height={205}
                  theme={theme}
                />
              ) : (
                <div className="flex h-[205px] items-center justify-center text-[13px] text-[var(--text-muted)]">
                  {loading ? "正在解析近期使用记录..." : "暂无近期电量记录"}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
