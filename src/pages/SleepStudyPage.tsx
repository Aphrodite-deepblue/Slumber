import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type * as echarts from "echarts";
import {
  Activity,
  AlertTriangle,
  Bell,
  ChevronDown,
  ChevronRight,
  Clock,
  Cpu,
  FileUp,
  Info,
  Moon,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Timer,
  Usb,
  Zap,
} from "lucide-react";
import EChartBox from "../components/EChartBox";
import ElevationBanner from "../components/ElevationBanner";
import { getSleepDiagnostics, parseSleepstudyXml } from "../services/api";
import type {
  SleepDiagnosticsData,
  SleepOffender,
  SleepSession,
  WakeDevice,
} from "../types/slumber";

interface SleepStudyPageProps {
  theme: "dark" | "light";
  isElevated: boolean;
  onRestartAdmin: () => void;
}

type ChartMetric = "drain_rate" | "wake_ms" | "drips";

function formatDuration(secs: number): string {
  if (!Number.isFinite(secs) || secs <= 0) return "0 分钟";
  const totalMinutes = Math.round(secs / 60);
  if (totalMinutes < 1) return `${Math.round(secs)} 秒`;
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const mins = totalMinutes % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days} 天`);
  if (hours > 0) parts.push(`${hours} 小时`);
  if (mins > 0 || parts.length === 0) parts.push(`${mins} 分钟`);
  return parts.join(" ");
}

function formatShortTime(raw: string): string {
  if (!raw) return "--";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) {
    return raw.replace("T", " ").slice(0, 16);
  }
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  return `${mm}-${dd} ${hh}:${mi}`;
}

function formatFullTime(raw: string): string {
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
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss}`;
}

function formatMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "--";
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)} s`;
  return `${Math.round(ms)} ms`;
}

function getDrainRateColor(rate: number | null | undefined, isDark: boolean): string {
  if (rate === null || rate === undefined) {
    return isDark ? "text-zinc-400" : "text-zinc-500";
  }
  if (rate >= 5) return isDark ? "text-rose-400" : "text-rose-600";
  if (rate >= 2) return isDark ? "text-amber-400" : "text-amber-600";
  return isDark ? "text-emerald-400" : "text-emerald-600";
}

function getDripsColor(drips: number | null | undefined, isDark: boolean): string {
  if (drips === null || drips === undefined) {
    return isDark ? "text-zinc-400" : "text-zinc-500";
  }
  if (drips >= 85) return isDark ? "text-emerald-400" : "text-emerald-600";
  if (drips >= 60) return isDark ? "text-amber-400" : "text-amber-600";
  return isDark ? "text-rose-400" : "text-rose-600";
}

export default function SleepStudyPage({
  theme,
  isElevated,
  onRestartAdmin,
}: SleepStudyPageProps) {
  const isDark = theme === "dark";

  const [data, setData] = useState<SleepDiagnosticsData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [importedFileName, setImportedFileName] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [onlyAbnormal, setOnlyAbnormal] = useState<boolean>(false);
  const [chartMetric, setChartMetric] = useState<ChartMetric>("drain_rate");

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const requestSeqRef = useRef(0);

  const loadDiagnostics = useCallback(async (isManual = false) => {
    const reqId = ++requestSeqRef.current;
    try {
      if (isManual) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);
      const result = await getSleepDiagnostics();
      if (reqId !== requestSeqRef.current) return;
      setData(result);
      setImportedFileName(null);

      // 自动展开第一条异常会话（或第一条会话）
      const firstTarget =
        result.sessions.find((s) => s.is_abnormal) ?? result.sessions[0];
      if (firstTarget) {
        setExpandedIds({ [firstTarget.id]: true });
      } else {
        setExpandedIds({});
      }

      // 根据数据可用性选择默认折线指标
      const hasDrain = result.sessions.some(
        (s) => s.drain_rate_per_hour !== null && s.drain_rate_per_hour !== undefined
      );
      const hasDrips = result.sessions.some(
        (s) => s.drips_percent !== null && s.drips_percent !== undefined
      );
      const hasWakeMs = result.sessions.some(
        (s) => s.wake_duration_ms !== null && s.wake_duration_ms !== undefined
      );
      if (hasDrain) {
        setChartMetric("drain_rate");
      } else if (hasDrips) {
        setChartMetric("drips");
      } else if (hasWakeMs) {
        setChartMetric("wake_ms");
      }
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
    void loadDiagnostics(false);
  }, [loadDiagnostics, isElevated]);

  const handleImportClick = () => {
    fileInputRef.current?.click();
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
      setData(parsed);
      setImportedFileName(file.name);

      const firstTarget =
        parsed.sessions.find((s) => s.is_abnormal) ?? parsed.sessions[0];
      setExpandedIds(firstTarget ? { [firstTarget.id]: true } : {});

      const hasDrain = parsed.sessions.some(
        (s) => s.drain_rate_per_hour !== null && s.drain_rate_per_hour !== undefined
      );
      const hasDrips = parsed.sessions.some(
        (s) => s.drips_percent !== null && s.drips_percent !== undefined
      );
      if (hasDrain) setChartMetric("drain_rate");
      else if (hasDrips) setChartMetric("drips");
      else setChartMetric("wake_ms");
    } catch (err) {
      if (reqId !== requestSeqRef.current) return;
      setError(
        `导入 XML 失败：${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      if (reqId === requestSeqRef.current) {
        setRefreshing(false);
      }
    }
  };

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  // 引擎徽章信息
  const engineBadge = useMemo(() => {
    if (importedFileName) {
      return {
        label: "导入预览模式 · Modern Standby XML",
        cls: isDark
          ? "bg-violet-500/15 text-violet-300 border-violet-500/30"
          : "bg-violet-50 text-violet-700 border-violet-200",
        dot: "bg-violet-400",
      };
    }
    const mode = data?.capabilities.active_mode?.toLowerCase() ?? "";
    const kind = data?.source_kind?.toLowerCase() ?? "";
    if (mode === "s0ix" || kind.includes("s0ix") || kind.includes("sleepstudy")) {
      return {
        label: "Modern Standby S0ix 引擎",
        cls: isDark
          ? "bg-indigo-500/15 text-indigo-300 border-indigo-500/30"
          : "bg-indigo-50 text-indigo-700 border-indigo-200",
        dot: "bg-indigo-400",
      };
    }
    if (mode === "s3" || kind.includes("s3") || kind.includes("event")) {
      return {
        label: "传统待机 S3 引擎",
        cls: isDark
          ? "bg-sky-500/15 text-sky-300 border-sky-500/30"
          : "bg-sky-50 text-sky-700 border-sky-200",
        dot: "bg-sky-400",
      };
    }
    return {
      label: "系统睡眠诊断引擎",
      cls: isDark
        ? "bg-zinc-800 text-zinc-300 border-zinc-700"
        : "bg-zinc-100 text-zinc-700 border-zinc-200",
      dot: "bg-zinc-400",
    };
  }, [data, importedFileName, isDark]);

  // KPI 汇总统计
  const summaryStats = useMemo(() => {
    const sessions = data?.sessions ?? [];
    const total = sessions.length;
    const abnormalCount = sessions.filter((s) => s.is_abnormal).length;

    const avgDurationSecs =
      total > 0
        ? sessions.reduce((acc, s) => acc + s.duration_secs, 0) / total
        : 0;

    const drainSessions = sessions.filter(
      (s) => s.drain_rate_per_hour !== null && s.drain_rate_per_hour !== undefined
    );
    const avgDrainRate =
      drainSessions.length > 0
        ? drainSessions.reduce(
            (acc, s) => acc + (s.drain_rate_per_hour ?? 0),
            0
          ) / drainSessions.length
        : null;

    const wakeSessions = sessions.filter(
      (s) => s.wake_duration_ms !== null && s.wake_duration_ms !== undefined
    );
    const avgWakeMs =
      wakeSessions.length > 0
        ? wakeSessions.reduce((acc, s) => acc + (s.wake_duration_ms ?? 0), 0) /
          wakeSessions.length
        : null;

    const dripsSessions = sessions.filter(
      (s) => s.drips_percent !== null && s.drips_percent !== undefined
    );
    const avgDrips =
      dripsSessions.length > 0
        ? dripsSessions.reduce((acc, s) => acc + (s.drips_percent ?? 0), 0) /
          dripsSessions.length
        : null;

    const topOffender = data?.top_offenders[0] ?? null;

    return {
      total,
      abnormalCount,
      avgDurationSecs,
      avgDrainRate,
      avgWakeMs,
      avgDrips,
      hasDrain: drainSessions.length > 0,
      hasWakeMs: wakeSessions.length > 0,
      hasDrips: dripsSessions.length > 0,
      topOffender,
    };
  }, [data]);

  // 过滤后的会话列表
  const filteredSessions = useMemo(() => {
    const sessions = data?.sessions ?? [];
    if (!onlyAbnormal) return sessions;
    return sessions.filter((s) => s.is_abnormal);
  }, [data, onlyAbnormal]);

  // 图表数据（取最近 18 条并按时间正序排列）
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
    const labels = chartSessions.map((s) => formatShortTime(s.start_time));
    const durationsHours = chartSessions.map((s) => ({
      value: Number((s.duration_secs / 3600).toFixed(2)),
      itemStyle: {
        color: s.is_abnormal
          ? isDark
            ? "rgba(244, 63, 94, 0.82)"
            : "rgba(225, 29, 72, 0.82)"
          : isDark
            ? "rgba(99, 102, 241, 0.78)"
            : "rgba(79, 70, 229, 0.78)",
        borderRadius: [4, 4, 0, 0],
      },
    }));

    let lineName = "每小时耗电率 (%/h)";
    let lineUnit = "%/h";
    let lineColor = isDark ? "#fbbf24" : "#d97706";
    let lineValues: (number | null)[] = chartSessions.map((s) =>
      s.drain_rate_per_hour !== null && s.drain_rate_per_hour !== undefined
        ? Number(s.drain_rate_per_hour.toFixed(2))
        : null
    );

    if (chartMetric === "wake_ms") {
      lineName = "唤醒耗时 (ms)";
      lineUnit = "ms";
      lineColor = isDark ? "#38bdf8" : "#0284c7";
      lineValues = chartSessions.map((s) =>
        s.wake_duration_ms !== null && s.wake_duration_ms !== undefined
          ? Math.round(s.wake_duration_ms)
          : null
      );
    } else if (chartMetric === "drips") {
      lineName = "DRIPS 深度睡眠 (%)";
      lineUnit = "%";
      lineColor = isDark ? "#34d399" : "#059669";
      lineValues = chartSessions.map((s) =>
        s.drips_percent !== null && s.drips_percent !== undefined
          ? Number(s.drips_percent.toFixed(1))
          : null
      );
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
        axisPointer: { type: "shadow" },
        backgroundColor: tooltipBg,
        borderColor: tooltipBorder,
        borderWidth: 1,
        textStyle: { color: tooltipText, fontSize: 12 },
        formatter: (params: unknown) => {
          const list = Array.isArray(params) ? params : [params];
          const idx = (list[0] as { dataIndex?: number })?.dataIndex ?? 0;
          const session = chartSessions[idx];
          if (!session) return "";
          const abnormalTag = session.is_abnormal
            ? `<span style="display:inline-block;margin-left:6px;padding:1px 6px;border-radius:4px;background:rgba(244,63,94,0.18);color:#fb7185;font-size:11px;">异常</span>`
            : "";
          const lines = [
            `<div style="font-weight:600;margin-bottom:4px;">${formatFullTime(session.start_time)}${abnormalTag}</div>`,
            `<div style="color:${axisLabelColor};margin-bottom:6px;font-size:11px;">唤醒源：${session.wake_source_friendly || session.wake_source || "未知"}</div>`,
            `<div style="display:flex;justify-content:space-between;gap:16px;"><span>睡眠时长</span><span style="font-family:monospace;font-weight:600;">${formatDuration(session.duration_secs)}</span></div>`,
          ];
          if (
            session.drain_rate_per_hour !== null &&
            session.drain_rate_per_hour !== undefined
          ) {
            lines.push(
              `<div style="display:flex;justify-content:space-between;gap:16px;"><span>耗电速率</span><span style="font-family:monospace;font-weight:600;color:#fbbf24;">${session.drain_rate_per_hour.toFixed(2)} %/h</span></div>`
            );
          }
          if (
            session.drips_percent !== null &&
            session.drips_percent !== undefined
          ) {
            lines.push(
              `<div style="display:flex;justify-content:space-between;gap:16px;"><span>DRIPS 占比</span><span style="font-family:monospace;font-weight:600;color:#34d399;">${session.drips_percent.toFixed(1)}%</span></div>`
            );
          }
          if (
            session.wake_duration_ms !== null &&
            session.wake_duration_ms !== undefined
          ) {
            lines.push(
              `<div style="display:flex;justify-content:space-between;gap:16px;"><span>唤醒耗时</span><span style="font-family:monospace;font-weight:600;color:#38bdf8;">${formatMs(session.wake_duration_ms)}</span></div>`
            );
          }
          return lines.join("");
        },
      },
      legend: {
        top: 0,
        right: 0,
        itemWidth: 10,
        itemHeight: 10,
        textStyle: { color: axisLabelColor, fontSize: 12 },
      },
      grid: {
        top: 38,
        left: 12,
        right: 12,
        bottom: 10,
        containLabel: true,
      },
      xAxis: {
        type: "category",
        data: labels,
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
          name: "时长 (h)",
          nameTextStyle: { color: axisLabelColor, fontSize: 11, padding: [0, 0, 0, 12] },
          splitLine: { lineStyle: { color: splitLineColor, type: "dashed" } },
          axisLabel: {
            color: axisLabelColor,
            fontSize: 11,
            fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
          },
        },
        {
          type: "value",
          name: lineUnit,
          min: chartMetric === "drips" ? 0 : undefined,
          max: chartMetric === "drips" ? 100 : undefined,
          nameTextStyle: { color: axisLabelColor, fontSize: 11 },
          splitLine: { show: false },
          axisLabel: {
            color: axisLabelColor,
            fontSize: 11,
            fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
          },
        },
      ],
      series: [
        {
          name: "睡眠时长 (h)",
          type: "bar",
          barMaxWidth: 26,
          data: durationsHours,
        },
        {
          name: lineName,
          type: "line",
          yAxisIndex: 1,
          smooth: 0.3,
          connectNulls: true,
          symbol: "circle",
          symbolSize: 6,
          lineStyle: { width: 2.2, color: lineColor },
          itemStyle: { color: lineColor },
          data: lineValues,
        },
      ],
    };
  }, [chartSessions, chartMetric, isDark]);

  // 语义化样式 Token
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
    btnSecondary: isDark
      ? "bg-zinc-900 hover:bg-zinc-800 text-zinc-200 border border-zinc-700/80"
      : "bg-white hover:bg-zinc-50 text-zinc-700 border border-zinc-300/90",
    btnPrimary: isDark
      ? "bg-indigo-500/20 hover:bg-indigo-500/30 text-indigo-300 border border-indigo-500/40"
      : "bg-indigo-600 hover:bg-indigo-700 text-white border border-indigo-600",
  };

  return (
    <div className="space-y-5 pb-6">
      {/* 隐藏 XML 文件选择器 */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".xml"
        onChange={handleFileChange}
        className="hidden"
      />

      {/* 顶部模式与操作栏（与顶栏标题保持清爽不重复） */}
      <div className={`flex flex-wrap items-center justify-between gap-3 rounded-xl p-4 ${ui.card}`}>
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${engineBadge.cls}`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${engineBadge.dot}`} />
              {engineBadge.label}
            </span>
          </div>
          <div className={`flex flex-wrap items-center gap-3 text-xs ${ui.muted}`}>
            {importedFileName ? (
              <span className="font-mono">
                当前预览文件：{importedFileName}
              </span>
            ) : data ? (
              <>
                <span>
                  固件支持：
                  <span className={`font-mono ${ui.text}`}>
                    {[
                      data.capabilities.supports_s0ix ? "S0ix 现代待机" : null,
                      data.capabilities.supports_s3 ? "S3 传统待机" : null,
                      data.capabilities.supports_hibernate ? "S4 休眠" : null,
                    ]
                      .filter(Boolean)
                      .join(" · ") || "未检测到标准睡眠状态"}
                  </span>
                </span>
                <span className={ui.faint}>|</span>
                <span>
                  数据源：<span className="font-mono">{data.source_kind}</span>
                </span>
              </>
            ) : (
              <span>正在分析系统睡眠会话与唤醒日志...</span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {importedFileName && (
            <button
              type="button"
              onClick={() => void loadDiagnostics(true)}
              disabled={refreshing}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 ${ui.btnSecondary}`}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              返回本机诊断
            </button>
          )}
          <button
            type="button"
            onClick={handleImportClick}
            disabled={refreshing}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 ${ui.btnSecondary}`}
          >
            <FileUp className="h-3.5 w-3.5" />
            导入 SleepStudy XML
          </button>
          <button
            type="button"
            onClick={() => void loadDiagnostics(true)}
            disabled={refreshing || loading}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 ${ui.btnPrimary}`}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
            />
            {refreshing ? "分析中..." : "刷新分析"}
          </button>
        </div>
      </div>

      {/* 权限降级横幅（S0ix 需要管理员权限） */}
      {!importedFileName &&
        data?.requires_elevation_for_s0ix &&
        !isElevated && (
          <ElevationBanner
            title="当前设备支持 Modern Standby (S0ix)，需管理员权限获取完整睡眠报告"
            description="普通权限下仅能读取基础系统事件日志，无法调用 powercfg /sleepstudy 获取 DRIPS 深度睡眠占比与硬件子系统耗电元凶。点击右侧按钮以管理员身份重启 Slumber 即可解锁完整分析。"
            onRestart={onRestartAdmin}
          />
        )}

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
          <div className="flex-1">
            <p className="font-medium">睡眠诊断数据采集遇到问题</p>
            <p className="mt-0.5 text-xs opacity-90">{error}</p>
          </div>
        </div>
      )}

      {/* 后端补充提示 */}
      {data?.summary_notice && (
        <div
          className={`flex items-start gap-2.5 rounded-xl border px-4 py-2.5 text-xs ${
            isDark
              ? "bg-indigo-500/10 border-indigo-500/25 text-indigo-200"
              : "bg-indigo-50/80 border-indigo-200/80 text-indigo-800"
          }`}
        >
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{data.summary_notice}</span>
        </div>
      )}

      {/* 初次加载骨架屏 */}
      {loading && !data ? (
        <div className="space-y-5 animate-pulse">
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
            {[0, 1, 2, 3].map((idx) => (
              <div
                key={idx}
                className={`h-24 rounded-xl ${isDark ? "bg-zinc-900/70" : "bg-zinc-200/70"}`}
              />
            ))}
          </div>
          <div
            className={`h-72 rounded-xl ${isDark ? "bg-zinc-900/70" : "bg-zinc-200/70"}`}
          />
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <div
              className={`h-80 rounded-xl lg:col-span-8 ${isDark ? "bg-zinc-900/70" : "bg-zinc-200/70"}`}
            />
            <div
              className={`h-80 rounded-xl lg:col-span-4 ${isDark ? "bg-zinc-900/70" : "bg-zinc-200/70"}`}
            />
          </div>
        </div>
      ) : (
        <>
          {/* KPI 统计卡片 */}
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
            {/* 会话数与异常数 */}
            <div className={`rounded-xl p-4 ${ui.card}`}>
              <div className="flex items-center justify-between">
                <span className={`text-xs font-medium ${ui.muted}`}>
                  近期睡眠会话
                </span>
                <Moon
                  className={`h-4 w-4 ${isDark ? "text-indigo-400" : "text-indigo-600"}`}
                />
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span
                  className={`font-mono text-2xl font-semibold tabular-nums ${ui.title}`}
                >
                  {summaryStats.total}
                </span>
                <span className={`text-xs ${ui.muted}`}>次记录</span>
              </div>
              <div className="mt-1.5 text-xs">
                {summaryStats.abnormalCount > 0 ? (
                  <span
                    className={isDark ? "text-rose-400" : "text-rose-600"}
                  >
                    含{" "}
                    <span className="font-mono font-semibold tabular-nums">
                      {summaryStats.abnormalCount}
                    </span>{" "}
                    次异常耗电/唤醒
                  </span>
                ) : (
                  <span
                    className={isDark ? "text-emerald-400" : "text-emerald-600"}
                  >
                    全部睡眠会话表现正常
                  </span>
                )}
              </div>
            </div>

            {/* 平均睡眠时长 */}
            <div className={`rounded-xl p-4 ${ui.card}`}>
              <div className="flex items-center justify-between">
                <span className={`text-xs font-medium ${ui.muted}`}>
                  平均睡眠时长
                </span>
                <Clock
                  className={`h-4 w-4 ${isDark ? "text-sky-400" : "text-sky-600"}`}
                />
              </div>
              <div className="mt-2 flex items-baseline gap-1.5">
                <span
                  className={`font-mono text-2xl font-semibold tabular-nums ${ui.title}`}
                >
                  {summaryStats.total > 0
                    ? (summaryStats.avgDurationSecs / 3600).toFixed(1)
                    : "--"}
                </span>
                <span className={`text-xs ${ui.muted}`}>小时</span>
              </div>
              <div className={`mt-1.5 text-xs ${ui.muted}`}>
                {summaryStats.total > 0
                  ? `约 ${formatDuration(summaryStats.avgDurationSecs)}`
                  : "暂无睡眠会话记录"}
              </div>
            </div>

            {/* 平均耗电率 / DRIPS / 唤醒耗时 */}
            <div className={`rounded-xl p-4 ${ui.card}`}>
              <div className="flex items-center justify-between">
                <span className={`text-xs font-medium ${ui.muted}`}>
                  {summaryStats.avgDrainRate !== null
                    ? "平均待机耗电率"
                    : summaryStats.avgDrips !== null
                      ? "平均 DRIPS 深度睡眠"
                      : "平均唤醒耗时"}
                </span>
                <Zap
                  className={`h-4 w-4 ${isDark ? "text-amber-400" : "text-amber-600"}`}
                />
              </div>
              <div className="mt-2 flex items-baseline gap-1.5">
                {summaryStats.avgDrainRate !== null ? (
                  <>
                    <span
                      className={`font-mono text-2xl font-semibold tabular-nums ${getDrainRateColor(
                        summaryStats.avgDrainRate,
                        isDark
                      )}`}
                    >
                      {summaryStats.avgDrainRate.toFixed(2)}
                    </span>
                    <span className={`text-xs ${ui.muted}`}>%/h</span>
                  </>
                ) : summaryStats.avgDrips !== null ? (
                  <>
                    <span
                      className={`font-mono text-2xl font-semibold tabular-nums ${getDripsColor(
                        summaryStats.avgDrips,
                        isDark
                      )}`}
                    >
                      {summaryStats.avgDrips.toFixed(1)}
                    </span>
                    <span className={`text-xs ${ui.muted}`}>%</span>
                  </>
                ) : (
                  <span
                    className={`font-mono text-2xl font-semibold tabular-nums ${ui.title}`}
                  >
                    {formatMs(summaryStats.avgWakeMs)}
                  </span>
                )}
              </div>
              <div className={`mt-1.5 text-xs ${ui.muted}`}>
                {summaryStats.avgDrips !== null && summaryStats.avgDrainRate !== null
                  ? `平均 DRIPS 占比 ${summaryStats.avgDrips.toFixed(1)}%`
                  : summaryStats.avgWakeMs !== null &&
                      summaryStats.avgDrainRate !== null
                    ? `平均唤醒耗时 ${formatMs(summaryStats.avgWakeMs)}`
                    : "理想待机耗电应 < 1.5 %/h"}
              </div>
            </div>

            {/* 头号唤醒源 */}
            <div className={`rounded-xl p-4 ${ui.card}`}>
              <div className="flex items-center justify-between">
                <span className={`text-xs font-medium ${ui.muted}`}>
                  高频唤醒 / 耗电元凶
                </span>
                <ShieldAlert
                  className={`h-4 w-4 ${isDark ? "text-rose-400" : "text-rose-600"}`}
                />
              </div>
              <div
                className={`mt-2 truncate text-base font-semibold ${ui.title}`}
                title={
                  summaryStats.topOffender?.friendly_name ||
                  summaryStats.topOffender?.name ||
                  "暂无异常元凶"
                }
              >
                {summaryStats.topOffender?.friendly_name ||
                  summaryStats.topOffender?.name ||
                  "暂无明显元凶"}
              </div>
              <div className={`mt-1.5 text-xs ${ui.muted}`}>
                {summaryStats.topOffender ? (
                  <>
                    命中{" "}
                    <span className="font-mono font-semibold tabular-nums">
                      {summaryStats.topOffender.hit_count}
                    </span>{" "}
                    次
                    {summaryStats.topOffender.active_percent !== null &&
                    summaryStats.topOffender.active_percent !== undefined
                      ? ` · 活跃 ${summaryStats.topOffender.active_percent.toFixed(1)}%`
                      : ` · ${summaryStats.topOffender.category}`}
                  </>
                ) : (
                  `共 ${data?.wake_armed_devices.length ?? 0} 个可唤醒外设`
                )}
              </div>
            </div>
          </div>

          {/* 睡眠会话可视化柱折图 */}
          <div className={`rounded-xl p-4 ${ui.card}`}>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className={`text-sm font-semibold ${ui.title}`}>
                  近期睡眠会话持续时长与能耗 / 唤醒表现
                </h2>
                <p className={`mt-0.5 text-xs ${ui.muted}`}>
                  柱状图表示单次睡眠时长（玫红色为异常会话），折线展示对应指标趋势
                </p>
              </div>
              <div
                className={`inline-flex rounded-lg p-0.5 text-xs ${
                  isDark
                    ? "bg-zinc-950 border border-zinc-800"
                    : "bg-zinc-100 border border-zinc-200"
                }`}
              >
                <button
                  type="button"
                  onClick={() => setChartMetric("drain_rate")}
                  className={`rounded-md px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                    chartMetric === "drain_rate"
                      ? isDark
                        ? "bg-zinc-800 text-zinc-100"
                        : "bg-white text-zinc-900 shadow-xs"
                      : ui.muted
                  }`}
                >
                  耗电率 %/h
                </button>
                <button
                  type="button"
                  onClick={() => setChartMetric("wake_ms")}
                  className={`rounded-md px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                    chartMetric === "wake_ms"
                      ? isDark
                        ? "bg-zinc-800 text-zinc-100"
                        : "bg-white text-zinc-900 shadow-xs"
                      : ui.muted
                  }`}
                >
                  唤醒耗时 ms
                </button>
                <button
                  type="button"
                  onClick={() => setChartMetric("drips")}
                  className={`rounded-md px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                    chartMetric === "drips"
                      ? isDark
                        ? "bg-zinc-800 text-zinc-100"
                        : "bg-white text-zinc-900 shadow-xs"
                      : ui.muted
                  }`}
                >
                  DRIPS %
                </button>
              </div>
            </div>

            {chartSessions.length > 0 ? (
              <EChartBox option={chartOption} height={260} theme={theme} />
            ) : (
              <div
                className={`flex h-52 flex-col items-center justify-center rounded-lg border border-dashed text-center ${ui.divider} ${ui.muted}`}
              >
                <Activity className="mb-2 h-7 w-7 opacity-40" />
                <p className="text-sm font-medium">暂无可绘制的睡眠会话数据</p>
                <p className="mt-1 text-xs opacity-80">
                  设备近期可能未进入睡眠，或可点击右上角导入外部 sleepstudy-report.xml 预览
                </p>
              </div>
            )}
          </div>

          {/* 下半区：左 8 列时间轴 + 右 4 列元凶与外设 */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {/* 左侧：交互式睡眠会话时间轴 */}
            <div className={`rounded-xl p-4 lg:col-span-8 ${ui.card}`}>
              <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h2 className={`text-sm font-semibold ${ui.title}`}>
                    睡眠会话时间轴
                  </h2>
                  <span
                    className={`rounded-full px-2 py-0.5 font-mono text-[11px] tabular-nums ${
                      isDark
                        ? "bg-zinc-800 text-zinc-300"
                        : "bg-zinc-100 text-zinc-600"
                    }`}
                  >
                    {filteredSessions.length} / {summaryStats.total}
                  </span>
                </div>

                <div
                  className={`inline-flex rounded-lg p-0.5 text-xs ${
                    isDark
                      ? "bg-zinc-950 border border-zinc-800"
                      : "bg-zinc-100 border border-zinc-200"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setOnlyAbnormal(false)}
                    className={`rounded-md px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                      !onlyAbnormal
                        ? isDark
                          ? "bg-zinc-800 text-zinc-100"
                          : "bg-white text-zinc-900 shadow-xs"
                        : ui.muted
                    }`}
                  >
                    全部会话
                  </button>
                  <button
                    type="button"
                    onClick={() => setOnlyAbnormal(true)}
                    className={`rounded-md px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                      onlyAbnormal
                        ? isDark
                          ? "bg-rose-500/20 text-rose-300"
                          : "bg-white text-rose-600 shadow-xs"
                        : ui.muted
                    }`}
                  >
                    仅看异常 ({summaryStats.abnormalCount})
                  </button>
                </div>
              </div>

              {filteredSessions.length === 0 ? (
                <div
                  className={`flex flex-col items-center justify-center rounded-lg border border-dashed py-14 text-center ${ui.divider} ${ui.muted}`}
                >
                  <Sparkles className="mb-2 h-7 w-7 opacity-40" />
                  <p className="text-sm font-medium">
                    {onlyAbnormal
                      ? "没有检测到异常睡眠会话"
                      : "未找到近期睡眠记录"}
                  </p>
                  <p className="mt-1 text-xs opacity-80">
                    {onlyAbnormal
                      ? "您的设备睡眠表现良好，可切回「全部会话」查看完整历史。"
                      : "待机并唤醒一次后点击「刷新分析」，或导入外部 SleepStudy XML 进行分析。"}
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {filteredSessions.map((session) => (
                    <SessionTimelineItem
                      key={session.id}
                      session={session}
                      expanded={Boolean(expandedIds[session.id])}
                      onToggle={() => toggleExpand(session.id)}
                      isDark={isDark}
                    />
                  ))}
                </div>
              )}
            </div>

            {/* 右侧：元凶排行 + 可唤醒外设 + 唤醒定时器 */}
            <div className="space-y-5 lg:col-span-4">
              {/* Top Offenders */}
              <div className={`rounded-xl p-4 ${ui.card}`}>
                <div className="mb-3 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <ShieldAlert
                      className={`h-4 w-4 ${isDark ? "text-rose-400" : "text-rose-600"}`}
                    />
                    <h2 className={`text-sm font-semibold ${ui.title}`}>
                      唤醒与耗电元凶排行
                    </h2>
                  </div>
                  <span className={`font-mono text-xs tabular-nums ${ui.muted}`}>
                    Top {data?.top_offenders.length ?? 0}
                  </span>
                </div>

                {data && data.top_offenders.length > 0 ? (
                  <div className="space-y-2.5">
                    {data.top_offenders.map((item, idx) => (
                      <OffenderCard
                        key={`${item.name}-${idx}`}
                        offender={item}
                        rank={idx + 1}
                        isDark={isDark}
                      />
                    ))}
                  </div>
                ) : (
                  <div
                    className={`rounded-lg border border-dashed px-3 py-6 text-center text-xs ${ui.divider} ${ui.muted}`}
                  >
                    暂无高频异常唤醒或高耗电元凶记录
                  </div>
                )}
              </div>

              {/* 具备唤醒权限的外设 (wake_armed) */}
              <div className={`rounded-xl p-4 ${ui.card}`}>
                <div className="mb-3 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Usb
                      className={`h-4 w-4 ${isDark ? "text-sky-400" : "text-sky-600"}`}
                    />
                    <h2 className={`text-sm font-semibold ${ui.title}`}>
                      具备唤醒权限的外设
                    </h2>
                  </div>
                  <span
                    className={`rounded-full px-2 py-0.5 font-mono text-[11px] tabular-nums ${
                      isDark
                        ? "bg-zinc-800 text-zinc-300"
                        : "bg-zinc-100 text-zinc-600"
                    }`}
                  >
                    wake_armed · {data?.wake_armed_devices.length ?? 0}
                  </span>
                </div>

                {data && data.wake_armed_devices.length > 0 ? (
                  <div className="space-y-2">
                    {data.wake_armed_devices.map((dev, idx) => (
                      <WakeDeviceCard
                        key={`${dev.name}-${idx}`}
                        device={dev}
                        isDark={isDark}
                      />
                    ))}
                  </div>
                ) : (
                  <div
                    className={`rounded-lg border border-dashed px-3 py-5 text-center text-xs ${ui.divider} ${ui.muted}`}
                  >
                    当前没有配置可唤醒系统的外设
                  </div>
                )}
              </div>

              {/* 活跃唤醒定时器 */}
              <div className={`rounded-xl p-4 ${ui.card}`}>
                <div className="mb-3 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Timer
                      className={`h-4 w-4 ${isDark ? "text-amber-400" : "text-amber-600"}`}
                    />
                    <h2 className={`text-sm font-semibold ${ui.title}`}>
                      系统唤醒定时器
                    </h2>
                  </div>
                  <span className={`font-mono text-xs tabular-nums ${ui.muted}`}>
                    {data?.wake_timers.length ?? 0}
                  </span>
                </div>

                {data && data.wake_timers.length > 0 ? (
                  <ul className="space-y-2">
                    {data.wake_timers.map((timer, idx) => (
                      <li
                        key={idx}
                        className={`flex items-start gap-2 rounded-lg p-2.5 text-xs ${
                          isDark
                            ? "bg-amber-500/10 border border-amber-500/20 text-amber-200"
                            : "bg-amber-50 border border-amber-200/80 text-amber-900"
                        }`}
                      >
                        <Bell className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span className="break-all leading-relaxed font-mono">
                          {timer}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div
                    className={`flex items-center gap-2 rounded-lg px-3 py-3 text-xs ${
                      isDark
                        ? "bg-emerald-500/10 border border-emerald-500/20 text-emerald-300"
                        : "bg-emerald-50 border border-emerald-200 text-emerald-700"
                    }`}
                  >
                    <Sparkles className="h-3.5 w-3.5 shrink-0" />
                    <span>当前无活跃的系统定时唤醒任务</span>
                  </div>
                )}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/* ---------------- 子组件：单次睡眠会话时间轴项 ---------------- */

function SessionTimelineItem({
  session,
  expanded,
  onToggle,
  isDark,
}: {
  session: SleepSession;
  expanded: boolean;
  onToggle: () => void;
  isDark: boolean;
}) {
  const hasBiosOrDriver =
    (session.bios_init_ms !== null && session.bios_init_ms !== undefined) ||
    (session.driver_init_ms !== null && session.driver_init_ms !== undefined) ||
    (session.wake_duration_ms !== null &&
      session.wake_duration_ms !== undefined);

  const biosMs = session.bios_init_ms ?? 0;
  const driverMs = session.driver_init_ms ?? 0;
  const totalWakeMs = Math.max(
    session.wake_duration_ms ?? biosMs + driverMs,
    biosMs + driverMs,
    1
  );
  const biosPct = Math.min(100, (biosMs / totalWakeMs) * 100);
  const driverPct = Math.min(100 - biosPct, (driverMs / totalWakeMs) * 100);

  return (
    <div
      className={`overflow-hidden rounded-xl border transition-colors ${
        session.is_abnormal
          ? isDark
            ? "border-rose-500/35 bg-rose-500/[0.04]"
            : "border-rose-200 bg-rose-50/40"
          : isDark
            ? "border-zinc-800/80 bg-zinc-950/50 hover:border-zinc-700/80"
            : "border-zinc-200/80 bg-zinc-50/50 hover:border-zinc-300"
      }`}
    >
      {/* 折叠头部 */}
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center justify-between gap-3 px-3.5 py-3 text-left cursor-pointer"
      >
        <div className="flex min-w-0 items-center gap-3">
          <span
            className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md ${
              isDark ? "text-zinc-400" : "text-zinc-500"
            }`}
          >
            {expanded ? (
              <ChevronDown className="h-4 w-4" />
            ) : (
              <ChevronRight className="h-4 w-4" />
            )}
          </span>

          <span
            className={`h-2.5 w-2.5 shrink-0 rounded-full ${
              session.is_abnormal
                ? "bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.65)]"
                : session.mode.toLowerCase().includes("s0")
                  ? "bg-indigo-400"
                  : "bg-sky-400"
            }`}
          />

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`font-mono text-xs font-medium tabular-nums ${
                  isDark ? "text-zinc-200" : "text-zinc-800"
                }`}
              >
                {formatShortTime(session.start_time)} →{" "}
                {formatShortTime(session.end_time)}
              </span>
              <span
                className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase ${
                  session.mode.toLowerCase().includes("s0")
                    ? isDark
                      ? "bg-indigo-500/15 text-indigo-300"
                      : "bg-indigo-100 text-indigo-700"
                    : isDark
                      ? "bg-sky-500/15 text-sky-300"
                      : "bg-sky-100 text-sky-700"
                }`}
              >
                {session.mode || "Sleep"}
              </span>
              {session.is_abnormal && (
                <span
                  className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                    isDark
                      ? "bg-rose-500/20 text-rose-300"
                      : "bg-rose-100 text-rose-700"
                  }`}
                >
                  <AlertTriangle className="h-2.5 w-2.5" />
                  异常会话
                </span>
              )}
            </div>
            <p
              className={`mt-0.5 truncate text-xs ${
                isDark ? "text-zinc-400" : "text-zinc-500"
              }`}
            >
              唤醒源：
              <span className={isDark ? "text-zinc-200" : "text-zinc-700"}>
                {session.wake_source_friendly || session.wake_source || "未知"}
              </span>
              {session.sleep_reason ? ` · 入睡：${session.sleep_reason}` : ""}
            </p>
          </div>
        </div>

        {/* 右侧核心数值 */}
        <div className="flex shrink-0 items-center gap-4 text-right">
          <div>
            <div
              className={`font-mono text-xs font-semibold tabular-nums ${
                isDark ? "text-zinc-100" : "text-zinc-900"
              }`}
            >
              {formatDuration(session.duration_secs)}
            </div>
            <div
              className={`text-[11px] ${isDark ? "text-zinc-500" : "text-zinc-400"}`}
            >
              睡眠时长
            </div>
          </div>

          {session.drain_rate_per_hour !== null &&
          session.drain_rate_per_hour !== undefined ? (
            <div className="min-w-[68px]">
              <div
                className={`font-mono text-xs font-semibold tabular-nums ${getDrainRateColor(
                  session.drain_rate_per_hour,
                  isDark
                )}`}
              >
                {session.drain_rate_per_hour.toFixed(2)} %/h
              </div>
              <div
                className={`font-mono text-[11px] tabular-nums ${
                  isDark ? "text-zinc-500" : "text-zinc-400"
                }`}
              >
                {session.drain_percent !== null &&
                session.drain_percent !== undefined
                  ? `-${session.drain_percent.toFixed(1)}%`
                  : "耗电速率"}
              </div>
            </div>
          ) : session.drips_percent !== null &&
            session.drips_percent !== undefined ? (
            <div className="min-w-[68px]">
              <div
                className={`font-mono text-xs font-semibold tabular-nums ${getDripsColor(
                  session.drips_percent,
                  isDark
                )}`}
              >
                {session.drips_percent.toFixed(1)}%
              </div>
              <div
                className={`text-[11px] ${isDark ? "text-zinc-500" : "text-zinc-400"}`}
              >
                DRIPS 占比
              </div>
            </div>
          ) : (
            <div className="min-w-[68px]">
              <div
                className={`font-mono text-xs font-semibold tabular-nums ${
                  isDark ? "text-sky-400" : "text-sky-600"
                }`}
              >
                {formatMs(session.wake_duration_ms)}
              </div>
              <div
                className={`text-[11px] ${isDark ? "text-zinc-500" : "text-zinc-400"}`}
              >
                唤醒耗时
              </div>
            </div>
          )}
        </div>
      </button>

      {/* 展开详情 */}
      {expanded && (
        <div
          className={`space-y-3 border-t px-4 py-3.5 text-xs ${
            isDark
              ? "border-zinc-800/80 bg-zinc-950/70"
              : "border-zinc-200/80 bg-white/80"
          }`}
        >
          {/* 详细信息网格 */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div
              className={`rounded-lg p-3 ${
                isDark
                  ? "bg-zinc-900/70 border border-zinc-800/70"
                  : "bg-zinc-50 border border-zinc-200/70"
              }`}
            >
              <div
                className={`text-[11px] font-medium ${isDark ? "text-zinc-400" : "text-zinc-500"}`}
              >
                起止时间与入睡原因
              </div>
              <div
                className={`mt-1.5 space-y-1 font-mono tabular-nums ${
                  isDark ? "text-zinc-200" : "text-zinc-800"
                }`}
              >
                <div>入睡：{formatFullTime(session.start_time)}</div>
                <div>唤醒：{formatFullTime(session.end_time)}</div>
              </div>
              <div
                className={`mt-1.5 ${isDark ? "text-zinc-400" : "text-zinc-600"}`}
              >
                入睡原因：{session.sleep_reason || "未知"}
              </div>
            </div>

            <div
              className={`rounded-lg p-3 ${
                isDark
                  ? "bg-zinc-900/70 border border-zinc-800/70"
                  : "bg-zinc-50 border border-zinc-200/70"
              }`}
            >
              <div
                className={`text-[11px] font-medium ${isDark ? "text-zinc-400" : "text-zinc-500"}`}
              >
                唤醒来源与排查建议
              </div>
              <div
                className={`mt-1.5 font-semibold ${isDark ? "text-zinc-100" : "text-zinc-900"}`}
              >
                {session.wake_source_friendly || session.wake_source || "未知"}
              </div>
              {session.wake_source &&
                session.wake_source !== session.wake_source_friendly && (
                  <div
                    className={`mt-0.5 break-all font-mono text-[11px] ${
                      isDark ? "text-zinc-500" : "text-zinc-400"
                    }`}
                  >
                    原始标识：{session.wake_source}
                  </div>
                )}
              {session.wake_advice && (
                <div
                  className={`mt-1.5 leading-relaxed ${
                    isDark ? "text-indigo-300/90" : "text-indigo-700"
                  }`}
                >
                  建议：{session.wake_advice}
                </div>
              )}
            </div>
          </div>

          {/* 耗电指标行 */}
          {(session.energy_drain_mwh !== null ||
            session.drain_percent !== null ||
            session.drain_rate_per_hour !== null) && (
            <div className="grid grid-cols-3 gap-2.5">
              <div
                className={`rounded-lg px-3 py-2 ${
                  isDark
                    ? "bg-zinc-900/60 border border-zinc-800/60"
                    : "bg-zinc-50 border border-zinc-200/70"
                }`}
              >
                <div
                  className={`text-[11px] ${isDark ? "text-zinc-400" : "text-zinc-500"}`}
                >
                  能量消耗
                </div>
                <div
                  className={`mt-0.5 font-mono text-sm font-semibold tabular-nums ${
                    isDark ? "text-zinc-100" : "text-zinc-900"
                  }`}
                >
                  {session.energy_drain_mwh !== null &&
                  session.energy_drain_mwh !== undefined
                    ? `${session.energy_drain_mwh.toLocaleString()} mWh`
                    : "--"}
                </div>
              </div>
              <div
                className={`rounded-lg px-3 py-2 ${
                  isDark
                    ? "bg-zinc-900/60 border border-zinc-800/60"
                    : "bg-zinc-50 border border-zinc-200/70"
                }`}
              >
                <div
                  className={`text-[11px] ${isDark ? "text-zinc-400" : "text-zinc-500"}`}
                >
                  掉电比例
                </div>
                <div
                  className={`mt-0.5 font-mono text-sm font-semibold tabular-nums ${
                    isDark ? "text-zinc-100" : "text-zinc-900"
                  }`}
                >
                  {session.drain_percent !== null &&
                  session.drain_percent !== undefined
                    ? `${session.drain_percent.toFixed(1)}%`
                    : "--"}
                </div>
              </div>
              <div
                className={`rounded-lg px-3 py-2 ${
                  isDark
                    ? "bg-zinc-900/60 border border-zinc-800/60"
                    : "bg-zinc-50 border border-zinc-200/70"
                }`}
              >
                <div
                  className={`text-[11px] ${isDark ? "text-zinc-400" : "text-zinc-500"}`}
                >
                  每小时耗电率
                </div>
                <div
                  className={`mt-0.5 font-mono text-sm font-semibold tabular-nums ${getDrainRateColor(
                    session.drain_rate_per_hour,
                    isDark
                  )}`}
                >
                  {session.drain_rate_per_hour !== null &&
                  session.drain_rate_per_hour !== undefined
                    ? `${session.drain_rate_per_hour.toFixed(2)} %/h`
                    : "--"}
                </div>
              </div>
            </div>
          )}

          {/* S0ix DRIPS 深度睡眠占比条 */}
          {session.drips_percent !== null &&
            session.drips_percent !== undefined && (
              <div
                className={`rounded-lg p-3 ${
                  isDark
                    ? "bg-zinc-900/60 border border-zinc-800/60"
                    : "bg-zinc-50 border border-zinc-200/70"
                }`}
              >
                <div className="mb-1.5 flex items-center justify-between">
                  <span
                    className={`font-medium ${isDark ? "text-zinc-300" : "text-zinc-700"}`}
                  >
                    DRIPS 深度低功耗占比（Modern Standby）
                  </span>
                  <span
                    className={`font-mono font-semibold tabular-nums ${getDripsColor(
                      session.drips_percent,
                      isDark
                    )}`}
                  >
                    {session.drips_percent.toFixed(1)}%
                  </span>
                </div>
                <div
                  className={`h-2 w-full overflow-hidden rounded-full ${
                    isDark ? "bg-zinc-800" : "bg-zinc-200"
                  }`}
                >
                  <div
                    className={`h-full rounded-full transition-all ${
                      session.drips_percent >= 85
                        ? "bg-emerald-500"
                        : session.drips_percent >= 60
                          ? "bg-amber-500"
                          : "bg-rose-500"
                    }`}
                    style={{
                      width: `${Math.max(0, Math.min(100, session.drips_percent))}%`,
                    }}
                  />
                </div>
              </div>
            )}

          {/* S3 BIOS / 驱动唤醒耗时分解 */}
          {hasBiosOrDriver && (
            <div
              className={`rounded-lg p-3 ${
                isDark
                  ? "bg-zinc-900/60 border border-zinc-800/60"
                  : "bg-zinc-50 border border-zinc-200/70"
              }`}
            >
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 font-medium ${
                    isDark ? "text-zinc-300" : "text-zinc-700"
                  }`}
                >
                  <Cpu className="h-3.5 w-3.5" />
                  S3 唤醒耗时分解
                </span>
                <span
                  className={`font-mono font-semibold tabular-nums ${
                    isDark ? "text-sky-400" : "text-sky-600"
                  }`}
                >
                  总计 {formatMs(session.wake_duration_ms)}
                </span>
              </div>
              <div
                className={`flex h-2 w-full overflow-hidden rounded-full ${
                  isDark ? "bg-zinc-800" : "bg-zinc-200"
                }`}
              >
                {biosPct > 0 && (
                  <div
                    className="h-full bg-indigo-500"
                    style={{ width: `${biosPct}%` }}
                    title={`BIOS 初始化: ${formatMs(session.bios_init_ms)}`}
                  />
                )}
                {driverPct > 0 && (
                  <div
                    className="h-full bg-sky-400"
                    style={{ width: `${driverPct}%` }}
                    title={`驱动恢复: ${formatMs(session.driver_init_ms)}`}
                  />
                )}
              </div>
              <div
                className={`mt-2 flex flex-wrap items-center gap-4 font-mono text-[11px] tabular-nums ${
                  isDark ? "text-zinc-400" : "text-zinc-600"
                }`}
              >
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-indigo-500" />
                  BIOS 初始化：{formatMs(session.bios_init_ms)}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-sky-400" />
                  驱动恢复：{formatMs(session.driver_init_ms)}
                </span>
              </div>
            </div>
          )}

          {/* 会话内活跃元凶 */}
          {session.offenders.length > 0 && (
            <div className="space-y-1.5">
              <div
                className={`text-[11px] font-medium ${isDark ? "text-zinc-400" : "text-zinc-500"}`}
              >
                本次会话活跃组件 / 元凶 ({session.offenders.length})
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {session.offenders.map((off, idx) => (
                  <div
                    key={`${off.name}-${idx}`}
                    className={`rounded-lg p-2.5 ${
                      isDark
                        ? "bg-zinc-900/70 border border-zinc-800/70"
                        : "bg-zinc-50 border border-zinc-200/80"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`truncate font-medium ${
                          isDark ? "text-zinc-100" : "text-zinc-900"
                        }`}
                      >
                        {off.friendly_name || off.name}
                      </span>
                      {off.active_percent !== null &&
                        off.active_percent !== undefined && (
                          <span
                            className={`shrink-0 font-mono font-semibold tabular-nums ${
                              off.active_percent >= 10
                                ? isDark
                                  ? "text-rose-400"
                                  : "text-rose-600"
                                : isDark
                                  ? "text-amber-400"
                                  : "text-amber-600"
                            }`}
                          >
                            {off.active_percent.toFixed(1)}%
                          </span>
                        )}
                    </div>
                    {off.advice && (
                      <p
                        className={`mt-1 text-[11px] leading-relaxed ${
                          isDark ? "text-zinc-400" : "text-zinc-600"
                        }`}
                      >
                        {off.advice}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ---------------- 子组件：元凶排行项 ---------------- */

function OffenderCard({
  offender,
  rank,
  isDark,
}: {
  offender: SleepOffender;
  rank: number;
  isDark: boolean;
}) {
  return (
    <div
      className={`rounded-lg border p-3 ${
        isDark
          ? "bg-zinc-950/60 border-zinc-800/70"
          : "bg-zinc-50/90 border-zinc-200/80"
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={`flex h-5 w-5 shrink-0 items-center justify-center rounded font-mono text-[11px] font-semibold tabular-nums ${
              rank === 1
                ? isDark
                  ? "bg-rose-500/20 text-rose-300"
                  : "bg-rose-100 text-rose-700"
                : rank === 2
                  ? isDark
                    ? "bg-amber-500/20 text-amber-300"
                    : "bg-amber-100 text-amber-700"
                  : isDark
                    ? "bg-zinc-800 text-zinc-400"
                    : "bg-zinc-200 text-zinc-600"
            }`}
          >
            {rank}
          </span>
          <div className="min-w-0">
            <div
              className={`truncate text-xs font-semibold ${
                isDark ? "text-zinc-100" : "text-zinc-900"
              }`}
              title={offender.friendly_name || offender.name}
            >
              {offender.friendly_name || offender.name}
            </div>
            {offender.name && offender.name !== offender.friendly_name && (
              <div
                className={`truncate font-mono text-[10px] ${
                  isDark ? "text-zinc-500" : "text-zinc-400"
                }`}
                title={offender.name}
              >
                {offender.name}
              </div>
            )}
          </div>
        </div>

        <div className="shrink-0 text-right font-mono text-xs tabular-nums">
          {offender.active_percent !== null &&
          offender.active_percent !== undefined ? (
            <span className={isDark ? "text-rose-400" : "text-rose-600"}>
              {offender.active_percent.toFixed(1)}%
            </span>
          ) : (
            <span className={isDark ? "text-amber-400" : "text-amber-600"}>
              {offender.hit_count} 次
            </span>
          )}
        </div>
      </div>

      {offender.advice && (
        <p
          className={`mt-2 text-[11px] leading-relaxed ${
            isDark ? "text-zinc-400" : "text-zinc-600"
          }`}
        >
          {offender.advice}
        </p>
      )}
    </div>
  );
}

/* ---------------- 子组件：可唤醒外设项 ---------------- */

function WakeDeviceCard({
  device,
  isDark,
}: {
  device: WakeDevice;
  isDark: boolean;
}) {
  return (
    <div
      className={`rounded-lg border p-2.5 ${
        isDark
          ? "bg-zinc-950/60 border-zinc-800/70"
          : "bg-zinc-50/90 border-zinc-200/80"
      }`}
    >
      <div
        className={`text-xs font-medium ${isDark ? "text-zinc-100" : "text-zinc-900"}`}
      >
        {device.friendly_name || device.name}
      </div>
      {device.name && device.name !== device.friendly_name && (
        <div
          className={`mt-0.5 break-all font-mono text-[10px] ${
            isDark ? "text-zinc-500" : "text-zinc-400"
          }`}
        >
          {device.name}
        </div>
      )}
      {device.advice && (
        <p
          className={`mt-1 text-[11px] leading-relaxed ${
            isDark ? "text-zinc-400" : "text-zinc-600"
          }`}
        >
          {device.advice}
        </p>
      )}
    </div>
  );
}
