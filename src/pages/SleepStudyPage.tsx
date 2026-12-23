import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type * as echarts from "echarts";
import { FileUp, RefreshCw, RotateCcw } from "lucide-react";
import EChartBox from "../components/EChartBox";
import ElevationBanner from "../components/ElevationBanner";
import { getSleepDiagnostics, parseSleepstudyXml } from "../services/api";
import type { SleepDiagnosticsData, SleepSession } from "../types/slumber";

interface SleepStudyPageProps {
  theme: "dark" | "light";
  isElevated: boolean;
  onRestartAdmin: () => void;
}

type ChartMetric = "drain_rate" | "wake_ms" | "drips";
type InspectorTab = "session" | "offenders" | "devices";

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

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const requestSeqRef = useRef(0);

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
      // S0ix 或耗电率覆盖率高时默认看耗电率/DRIPS；传统 S3 模式优先展示连续完整的唤醒耗时曲线
      if (hasDrips) {
        setChartMetric("drain_rate");
      } else if (hasWakeMs && drainCount < Math.ceil(result.sessions.length * 0.5)) {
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

  useEffect(() => {
    void loadDiagnostics(false);
  }, [loadDiagnostics, isElevated]);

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
      (s) => s.drain_rate_per_hour !== null && s.drain_rate_per_hour !== undefined,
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
          fontSize: 11.5,
          fontFamily: uiFont,
          hideOverlap: true,
        },
      },
      yAxis: [
        {
          type: "value",
          name: "小时",
          splitNumber: 3,
          nameTextStyle: { color: axisColor, fontSize: 11.5, fontFamily: uiFont },
          splitLine: { lineStyle: { color: gridColor } },
          axisLabel: {
            color: axisColor,
            fontSize: 11.5,
            fontFamily: uiFont,
          },
        },
        {
          type: "value",
          name: lineUnit,
          splitNumber: 3,
          min: chartMetric === "drips" ? 0 : undefined,
          max: chartMetric === "drips" ? 100 : undefined,
          nameTextStyle: { color: axisColor, fontSize: 11.5, fontFamily: uiFont },
          splitLine: { show: false },
          axisLabel: {
            color: axisColor,
            fontSize: 11.5,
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
            onClick={() => void loadDiagnostics(true)}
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
      {((!importedFileName && data?.requires_elevation_for_s0ix && !isElevated) ||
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
            <div
              className="text-[12px]"
              style={{ color: "var(--sem-rose)" }}
            >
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
          className="grid shrink-0 grid-cols-4 border-t px-4 py-3 lg:w-[340px] lg:grid-cols-2 lg:gap-x-4 lg:gap-y-3 lg:border-t-0 lg:border-l"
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

      {/* 下半主体：Argus Master-Detail（左侧 34px 高清晰表 + 右侧 340px 检查器） */}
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

        {/* 右侧 340px 检查器（会话详情 / 元凶排行 / 可唤醒外设） */}
        <aside
          className="flex min-h-0 w-full shrink-0 flex-col border-t lg:w-[340px] lg:border-t-0 lg:border-l"
          style={{ borderColor: "var(--border-hairline)" }}
        >
          <div
            className="flex shrink-0 items-center justify-between border-b px-3 py-2"
            style={{ borderColor: "var(--border-hairline)" }}
          >
            <div className="slumber-segmented w-full justify-between">
              <button
                type="button"
                data-active={inspectorTab === "session"}
                onClick={() => setInspectorTab("session")}
                className="slumber-segmented-item flex-1"
              >
                会话详情
              </button>
              <button
                type="button"
                data-active={inspectorTab === "offenders"}
                onClick={() => setInspectorTab("offenders")}
                className="slumber-segmented-item flex-1"
              >
                元凶 ({data?.top_offenders.length ?? 0})
              </button>
              <button
                type="button"
                data-active={inspectorTab === "devices"}
                onClick={() => setInspectorTab("devices")}
                className="slumber-segmented-item flex-1"
              >
                唤醒外设 ({data?.wake_armed_devices.length ?? 0})
              </button>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-4 text-[13px]">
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
                      <div className="font-code mt-0.5 truncate text-[11.5px] text-[var(--text-muted)]">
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

            {inspectorTab === "devices" && (
              <div className="space-y-3.5">
                {(data?.wake_armed_devices ?? []).length === 0 ? (
                  <div className="py-6 text-center text-[var(--text-muted)]">
                    当前无启用唤醒权限的外设
                  </div>
                ) : (
                  data?.wake_armed_devices.map((dev, idx) => (
                    <div
                      key={`${dev.name}-${idx}`}
                      className="border-b pb-3 last:border-b-0"
                      style={{ borderColor: "var(--border-subtle)" }}
                    >
                      <div className="font-semibold text-[var(--text-primary)]">
                        {dev.friendly_name}
                      </div>
                      <div className="font-code mt-0.5 break-all text-[11.5px] text-[var(--text-muted)]">
                        {dev.name}
                      </div>
                      <p className="mt-1.5 text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
                        {dev.advice}
                      </p>
                    </div>
                  ))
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
          </div>
        </aside>
      </div>
    </div>
  );
}
