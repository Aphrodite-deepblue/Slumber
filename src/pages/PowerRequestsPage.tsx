import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  Ban,
  CheckCircle2,
  Coffee,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Search,
  Square,
  Undo2,
} from "lucide-react";
import ElevationBanner from "../components/ElevationBanner";
import {
  addRequestOverride,
  getKeepAwakeStatus,
  getPowerRequests,
  listRequestOverrides,
  listRunningProcesses,
  removeRequestOverride,
  setKeepAwake,
} from "../services/api";
import type {
  KeepAwakeStatus,
  PowerRequestItem,
  PowerRequestOverride,
  PowerRequestsData,
} from "../types/slumber";

export interface PowerRequestsPageProps {
  isActive: boolean;
  theme: "dark" | "light";
  isElevated: boolean;
  onRestartAdmin: () => void;
  onKeepAwakeChange?: (status: KeepAwakeStatus) => void;
}

type ViewMode = "active" | "overrides";
type AwakePreset = "indefinite" | "30" | "60" | "120" | "process";

const AWAKE_PRESETS: { id: AwakePreset; label: string }[] = [
  { id: "indefinite", label: "无限期" },
  { id: "30", label: "30 分钟" },
  { id: "60", label: "1 小时" },
  { id: "120", label: "2 小时" },
  { id: "process", label: "直到进程退出" },
];

const CHANNEL_DOCS = [
  {
    key: "DISPLAY",
    label: "阻止自动息屏",
    desc: "视频播放、在线会议共享、全屏演示或游戏进程通常持有显示锁",
  },
  {
    key: "SYSTEM",
    label: "阻止进入睡眠",
    desc: "音频流占用、文件下载、后台备份、杀毒扫描或驱动阻止系统休眠",
  },
  {
    key: "AWAYMODE",
    label: "离开模式锁",
    desc: "允许关闭显示器但保持主机在后台继续执行媒体录制/任务",
  },
  {
    key: "EXECUTION",
    label: "后台执行锁",
    desc: "防止现代待机挂起中断关键系统服务或进程执行",
  },
];

function formatScanTime(ms?: number): string {
  if (!ms) return "--:--:--";
  return new Date(ms).toLocaleTimeString("zh-CN", {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function formatCountdown(secs: number | null | undefined): string {
  if (secs === null || secs === undefined || !Number.isFinite(secs)) {
    return "--:--";
  }
  const safe = Math.max(0, Math.floor(secs));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) {
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function extractOverrideTarget(item: PowerRequestItem): {
  callerType: string;
  targetName: string;
} {
  const rawType = (item.entry_type || "PROCESS").trim().toUpperCase();
  const callerType =
    rawType === "DRIVER" || rawType === "SERVICE" || rawType === "PROCESS"
      ? rawType
      : "PROCESS";
  const rawTarget = item.target.trim();

  if (callerType === "SERVICE") {
    const match = rawTarget.match(/\(([^)]+)\)\s*$/);
    if (match?.[1]) {
      return { callerType, targetName: match[1].trim() };
    }
  }

  if (callerType === "PROCESS") {
    const cleaned = rawTarget.replace(/\s+\([^)]*\)\s*$/, "").trim();
    const parts = cleaned.split(/[\\/]/);
    const basename = parts[parts.length - 1]?.trim();
    if (basename) {
      return { callerType, targetName: basename };
    }
  }

  return { callerType, targetName: rawTarget };
}

function CompactSwitch({
  checked,
  disabled,
  isDark,
  onChange,
  label,
}: {
  checked: boolean;
  disabled?: boolean;
  isDark: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <label
      className="inline-flex cursor-pointer select-none items-center gap-1.5 text-[12.5px] text-[var(--text-secondary)]"
      style={disabled ? { opacity: 0.55, cursor: "not-allowed" } : undefined}
    >
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className="relative inline-flex h-[16px] w-[28px] shrink-0 items-center rounded-full border transition-colors duration-150"
        style={{
          backgroundColor: checked ? "var(--accent)" : "var(--bg-control)",
          borderColor: checked ? "transparent" : "var(--border-strong)",
          cursor: disabled ? "not-allowed" : "pointer",
        }}
      >
        <span
          className="inline-block h-[10px] w-[10px] rounded-full transition-transform duration-150"
          style={{
            transform: checked ? "translateX(14px)" : "translateX(2px)",
            backgroundColor: checked
              ? isDark
                ? "#0b0c0e"
                : "#ffffff"
              : "var(--text-secondary)",
          }}
        />
      </button>
      <span>{label}</span>
    </label>
  );
}

export default function PowerRequestsPage({
  isActive,
  theme,
  isElevated,
  onRestartAdmin,
  onKeepAwakeChange,
}: PowerRequestsPageProps) {
  const isDark = theme === "dark";
  // 视角切换：活跃电源锁 / 已忽略规则
  const [viewMode, setViewMode] = useState<ViewMode>("active");

  // 活跃电源锁状态
  const [data, setData] = useState<PowerRequestsData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [autoPoll, setAutoPoll] = useState(true);
  const [categoryFilter, setCategoryFilter] = useState<string>("ALL");

  // 忽略规则状态
  const [overrides, setOverrides] = useState<PowerRequestOverride[]>([]);
  const [overridesLoading, setOverridesLoading] = useState(false);
  const [overrideBusyKey, setOverrideBusyKey] = useState<string | null>(null);
  const [overrideFeedback, setOverrideFeedback] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  // Keep Awake 临时常亮状态（完全免提权）
  const [keepAwake, setKeepAwakeState] = useState<KeepAwakeStatus | null>(null);
  const [localRemainingSecs, setLocalRemainingSecs] = useState<number | null>(
    null,
  );
  const [awakePreset, setAwakePreset] = useState<AwakePreset>("60");
  const [keepDisplayOn, setKeepDisplayOn] = useState(true);
  const [stopOnBattery, setStopOnBattery] = useState(false);
  const [awakeBusy, setAwakeBusy] = useState(false);
  const [awakeError, setAwakeError] = useState<string | null>(null);

  // 进程模式下拉列表
  const [processes, setProcesses] = useState<string[]>([]);
  const [processesLoading, setProcessesLoading] = useState(false);
  const [processFilter, setProcessFilter] = useState("");
  const [selectedProcess, setSelectedProcess] = useState("");

  const seqRef = useRef(0);
  const overridesSeqRef = useRef(0);
  const hasLoadedRef = useRef(false);
  const onKeepAwakeChangeRef = useRef(onKeepAwakeChange);
  onKeepAwakeChangeRef.current = onKeepAwakeChange;

  const syncKeepAwakeStatus = useCallback(async () => {
    try {
      const status = await getKeepAwakeStatus();
      setKeepAwakeState(status);
      setLocalRemainingSecs(status.remaining_secs ?? null);
      if (status.active) {
        setKeepDisplayOn(status.keep_display_on);
        setStopOnBattery(status.stop_on_battery);
        if (status.mode === "indefinite") {
          setAwakePreset("indefinite");
        } else if (status.mode === "process") {
          setAwakePreset("process");
          if (status.target_process) {
            setSelectedProcess(status.target_process);
          }
        }
      }
      onKeepAwakeChangeRef.current?.(status);
    } catch (err) {
      setAwakeError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const loadProcesses = useCallback(async () => {
    setProcessesLoading(true);
    try {
      const list = await listRunningProcesses();
      setProcesses(list);
      setSelectedProcess((prev) =>
        prev && list.includes(prev) ? prev : (list[0] ?? ""),
      );
    } catch (err) {
      setAwakeError(err instanceof Error ? err.message : String(err));
    } finally {
      setProcessesLoading(false);
    }
  }, []);

  const loadOverrides = useCallback(async () => {
    if (!isElevated) return;
    const reqId = ++overridesSeqRef.current;
    setOverridesLoading(true);
    try {
      const list = await listRequestOverrides();
      if (reqId !== overridesSeqRef.current) return;
      setOverrides(list);
    } catch (err) {
      if (reqId !== overridesSeqRef.current) return;
      setOverrideFeedback({
        type: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      if (reqId === overridesSeqRef.current) {
        setOverridesLoading(false);
      }
    }
  }, [isElevated]);

  const scanNow = useCallback(async (showSpinner = true) => {
    const reqId = ++seqRef.current;
    if (showSpinner) setLoading(true);
    try {
      const res = await getPowerRequests();
      if (reqId !== seqRef.current) return;
      hasLoadedRef.current = true;
      setData(res);
      setError(null);
    } catch (err) {
      if (reqId !== seqRef.current) return;
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (showSpinner && reqId === seqRef.current) {
        setLoading(false);
      }
    }
  }, []);

  // 挂载、页面激活及托盘/后台变更事件时实时同步 Keep Awake 状态
  useEffect(() => {
    if (!isActive) return;
    void syncKeepAwakeStatus();

    let cancelled = false;
    let unlisten: (() => void) | undefined;
    listen("slumber://runtime-changed", () => {
      if (!cancelled) void syncKeepAwakeStatus();
    })
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      if (unlisten) unlisten();
    };
  }, [isActive, syncKeepAwakeStatus]);

  // 选中“直到进程退出”时加载运行中的进程列表
  useEffect(() => {
    if (awakePreset === "process" && processes.length === 0) {
      void loadProcesses();
    }
  }, [awakePreset, processes.length, loadProcesses]);

  // Keep Awake 实时倒计时与状态校准
  useEffect(() => {
    if (!keepAwake?.active) return;

    if (keepAwake.mode === "timed") {
      let tickCount = 0;
      const timer = window.setInterval(() => {
        tickCount += 1;
        setLocalRemainingSecs((prev) => {
          if (prev === null) return null;
          if (prev <= 1) {
            void syncKeepAwakeStatus();
            return 0;
          }
          return prev - 1;
        });
        if (tickCount % 10 === 0) {
          void syncKeepAwakeStatus();
        }
      }, 1000);
      return () => window.clearInterval(timer);
    }

    if (keepAwake.mode === "process" || keepAwake.stop_on_battery) {
      const timer = window.setInterval(() => {
        void syncKeepAwakeStatus();
      }, 4000);
      return () => window.clearInterval(timer);
    }
  }, [
    keepAwake?.active,
    keepAwake?.mode,
    keepAwake?.stop_on_battery,
    syncKeepAwakeStatus,
  ]);

  // 提权后自动扫描活跃电源锁 + 拉取已忽略规则
  useEffect(() => {
    if (!isActive || !isElevated) return;

    void loadOverrides();

    let cancelled = false;
    let timerId: number | null = null;

    const tick = async (firstLoad: boolean) => {
      await scanNow(firstLoad);
      if (!cancelled && autoPoll) {
        timerId = window.setTimeout(() => {
          void tick(false);
        }, 3000);
      }
    };

    void tick(!hasLoadedRef.current);
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [isActive, isElevated, autoPoll, scanNow, loadOverrides]);

  const filteredProcesses = useMemo(() => {
    const q = processFilter.trim().toLowerCase();
    if (!q) return processes;
    return processes.filter((p) => p.toLowerCase().includes(q));
  }, [processes, processFilter]);

  const effectiveTargetProcess = useMemo(() => {
    if (selectedProcess && filteredProcesses.includes(selectedProcess)) {
      return selectedProcess;
    }
    return filteredProcesses[0] ?? selectedProcess;
  }, [filteredProcesses, selectedProcess]);

  const handleStartOrUpdateAwake = async (overridesOpt?: {
    displayOn?: boolean;
    stopBatt?: boolean;
  }) => {
    const displayOn = overridesOpt?.displayOn ?? keepDisplayOn;
    const stopBatt = overridesOpt?.stopBatt ?? stopOnBattery;

    if (awakePreset === "process" && !effectiveTargetProcess) {
      setAwakeError("请先选择要跟踪的目标进程");
      return;
    }

    setAwakeBusy(true);
    setAwakeError(null);
    try {
      const request =
        awakePreset === "indefinite"
          ? {
              mode: "indefinite",
              duration_mins: null,
              target_process: null,
              keep_display_on: displayOn,
              stop_on_battery: stopBatt,
            }
          : awakePreset === "process"
            ? {
                mode: "process",
                duration_mins: null,
                target_process: effectiveTargetProcess,
                keep_display_on: displayOn,
                stop_on_battery: stopBatt,
              }
            : {
                mode: "timed",
                duration_mins: Number(awakePreset),
                target_process: null,
                keep_display_on: displayOn,
                stop_on_battery: stopBatt,
              };

      const res = await setKeepAwake(request);
      setKeepAwakeState(res);
      setLocalRemainingSecs(res.remaining_secs ?? null);
      onKeepAwakeChangeRef.current?.(res);
    } catch (err) {
      setAwakeError(err instanceof Error ? err.message : String(err));
    } finally {
      setAwakeBusy(false);
    }
  };

  const handleStopAwake = async () => {
    setAwakeBusy(true);
    setAwakeError(null);
    try {
      const res = await setKeepAwake({
        mode: "off",
        duration_mins: null,
        target_process: null,
        keep_display_on: keepDisplayOn,
        stop_on_battery: stopOnBattery,
      });
      setKeepAwakeState(res);
      setLocalRemainingSecs(null);
      onKeepAwakeChangeRef.current?.(res);
    } catch (err) {
      setAwakeError(err instanceof Error ? err.message : String(err));
    } finally {
      setAwakeBusy(false);
    }
  };

  const handleToggleDisplayOn = (next: boolean) => {
    setKeepDisplayOn(next);
    if (keepAwake?.active) {
      void handleStartOrUpdateAwake({ displayOn: next });
    }
  };

  const handleToggleStopOnBattery = (next: boolean) => {
    setStopOnBattery(next);
    if (keepAwake?.active) {
      void handleStartOrUpdateAwake({ stopBatt: next });
    }
  };

  const handleIgnoreRequest = async (item: PowerRequestItem) => {
    const { callerType, targetName } = extractOverrideTarget(item);
    const category = item.category.toUpperCase();
    const busyKey = `add:${callerType}:${targetName}:${category}`;
    setOverrideBusyKey(busyKey);
    setOverrideFeedback(null);
    try {
      await addRequestOverride(callerType, targetName, [category]);
      await Promise.all([scanNow(false), loadOverrides()]);
      setOverrideFeedback({
        type: "ok",
        text: `已添加忽略规则：${callerType} · ${targetName} (${category})`,
      });
    } catch (err) {
      setOverrideFeedback({
        type: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setOverrideBusyKey(null);
    }
  };

  const handleRemoveOverride = async (rule: PowerRequestOverride) => {
    const busyKey = `rm:${rule.caller_type}:${rule.target}`;
    setOverrideBusyKey(busyKey);
    setOverrideFeedback(null);
    try {
      await removeRequestOverride(rule.caller_type, rule.target);
      await Promise.all([loadOverrides(), scanNow(false)]);
      setOverrideFeedback({
        type: "ok",
        text: `已撤销忽略规则：${rule.caller_type} · ${rule.target}`,
      });
    } catch (err) {
      setOverrideFeedback({
        type: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setOverrideBusyKey(null);
    }
  };

  const counts = useMemo(() => {
    const map: Record<string, number> = {
      ALL: 0,
      DISPLAY: 0,
      SYSTEM: 0,
      AWAYMODE: 0,
      EXECUTION: 0,
      OTHER: 0,
    };
    for (const item of data?.items ?? []) {
      map.ALL += 1;
      const k = item.category.toUpperCase();
      if (k in map) map[k] += 1;
      else map.OTHER += 1;
    }
    return map;
  }, [data]);

  const filteredItems = useMemo(() => {
    const list = data?.items ?? [];
    if (categoryFilter === "ALL") return list;
    if (categoryFilter === "OTHER") {
      return list.filter(
        (i) =>
          !["DISPLAY", "SYSTEM", "AWAYMODE", "EXECUTION"].includes(
            i.category.toUpperCase(),
          ),
      );
    }
    return list.filter((i) => i.category.toUpperCase() === categoryFilter);
  }, [data, categoryFilter]);

  const needsElevation = !isElevated || Boolean(data?.requires_elevation);

  const awakeStatusLabel = useMemo(() => {
    if (!keepAwake?.active) return "未开启";
    if (keepAwake.mode === "timed") {
      return `保持常亮中 · 剩余 ${formatCountdown(localRemainingSecs)}`;
    }
    if (keepAwake.mode === "process") {
      return `保持常亮中 · 跟踪 ${keepAwake.target_process || "目标进程"}`;
    }
    return "保持常亮中 · 无限期";
  }, [keepAwake, localRemainingSecs]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* 顶部紧凑 Keep Awake 临时常亮控制条（完全免提权，随时可用） */}
      <div
        className="shrink-0 border-b px-3.5 py-2"
        style={{
          borderColor: "var(--border-hairline)",
          backgroundColor: "var(--bg-surface)",
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          {/* 左侧：状态指示 */}
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[var(--text-primary)]">
              <Coffee className="h-3.5 w-3.5 text-[var(--accent)]" />
              Keep Awake
            </span>
            <span
              className="tnum inline-flex items-center gap-1.5 text-[12.5px] font-medium"
              style={{
                color: keepAwake?.active
                  ? "var(--sem-green)"
                  : "var(--text-muted)",
              }}
            >
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{
                  backgroundColor: keepAwake?.active
                    ? "var(--sem-green)"
                    : "transparent",
                  border: keepAwake?.active
                    ? "none"
                    : "1.5px solid var(--text-muted)",
                }}
              />
              <span className="truncate">{awakeStatusLabel}</span>
            </span>
          </div>

          {/* 右侧：模式分段 + 两个轻量开关 + 开启/停止按钮 */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="slumber-segmented">
              {AWAKE_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  data-active={awakePreset === preset.id}
                  onClick={() => setAwakePreset(preset.id)}
                  className="slumber-segmented-item"
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-3">
              <CompactSwitch
                checked={keepDisplayOn}
                disabled={awakeBusy}
                isDark={isDark}
                onChange={handleToggleDisplayOn}
                label="同时阻止息屏"
              />
              <CompactSwitch
                checked={stopOnBattery}
                disabled={awakeBusy}
                isDark={isDark}
                onChange={handleToggleStopOnBattery}
                label="拔电自动停止"
              />
            </div>

            <div className="flex items-center gap-1.5">
              {keepAwake?.active ? (
                <>
                  <button
                    type="button"
                    onClick={() => void handleStartOrUpdateAwake()}
                    disabled={awakeBusy}
                    className="slumber-btn"
                  >
                    {awakeBusy ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : null}
                    应用模式
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleStopAwake()}
                    disabled={awakeBusy}
                    className="slumber-btn"
                    style={{
                      borderColor: "var(--sem-rose)",
                      color: "var(--sem-rose)",
                      backgroundColor: "var(--sem-rose-bg)",
                    }}
                  >
                    <Square className="h-3 w-3" />
                    停止常亮
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleStartOrUpdateAwake()}
                  disabled={awakeBusy}
                  className="slumber-btn slumber-btn-accent"
                >
                  {awakeBusy ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Play className="h-3 w-3" />
                  )}
                  开启常亮
                </button>
              )}
            </div>
          </div>
        </div>

        {/* 进程模式专属筛选与选择条 */}
        {awakePreset === "process" && (
          <div
            className="mt-2 flex flex-wrap items-center gap-2 border-t pt-2"
            style={{ borderColor: "var(--border-subtle)" }}
          >
            <span className="text-[12px] text-[var(--text-muted)]">
              目标进程（退出后自动恢复休眠）：
            </span>
            <div className="relative flex items-center">
              <Search className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-[var(--text-muted)]" />
              <input
                type="text"
                value={processFilter}
                onChange={(e) => setProcessFilter(e.target.value)}
                placeholder="筛选进程名..."
                className="h-7 w-[160px] rounded-[5px] border pr-2 pl-7 text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                style={{
                  backgroundColor: "var(--bg-control)",
                  borderColor: "var(--border-hairline)",
                }}
              />
            </div>
            <select
              value={effectiveTargetProcess}
              onChange={(e) => setSelectedProcess(e.target.value)}
              disabled={processesLoading || filteredProcesses.length === 0}
              className="font-code h-7 min-w-[200px] max-w-[300px] rounded-[5px] border px-2 text-[12px] text-[var(--text-primary)]"
              style={{
                backgroundColor: "var(--bg-control)",
                borderColor: "var(--border-hairline)",
              }}
            >
              {filteredProcesses.length === 0 ? (
                <option value="">
                  {processesLoading ? "正在读取进程..." : "无匹配进程"}
                </option>
              ) : (
                filteredProcesses.map((proc) => (
                  <option key={proc} value={proc}>
                    {proc}
                  </option>
                ))
              )}
            </select>
            <button
              type="button"
              onClick={() => void loadProcesses()}
              disabled={processesLoading}
              className="slumber-btn !h-7 !px-2 !text-[12px]"
            >
              <RefreshCw
                className={`h-3 w-3 ${processesLoading ? "animate-spin" : ""}`}
              />
              刷新进程
            </button>
          </div>
        )}

        {awakeError && (
          <div
            className="mt-1.5 text-[12px]"
            style={{ color: "var(--sem-rose)" }}
          >
            Keep Awake 操作失败：{awakeError}
          </div>
        )}
      </div>

      {/* 电源锁视角切换 & 通道过滤工具条 */}
      <div
        className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3.5 py-1.5"
        style={{ borderColor: "var(--border-hairline)" }}
      >
        <div className="flex flex-wrap items-center gap-2">
          {/* 视角切换：活跃电源锁 / 已忽略规则 */}
          <div className="slumber-segmented">
            <button
              type="button"
              data-active={viewMode === "active"}
              onClick={() => setViewMode("active")}
              className="slumber-segmented-item tnum"
            >
              活跃电源锁 ({counts.ALL})
            </button>
            <button
              type="button"
              data-active={viewMode === "overrides"}
              onClick={() => {
                setViewMode("overrides");
                void loadOverrides();
              }}
              className="slumber-segmented-item tnum"
            >
              已忽略规则 ({overrides.length})
            </button>
          </div>

          {/* 活跃锁通道筛选器 */}
          {viewMode === "active" && (
            <div className="slumber-segmented">
              {[
                { id: "ALL", label: `全部 (${counts.ALL})` },
                { id: "DISPLAY", label: `DISPLAY (${counts.DISPLAY})` },
                { id: "SYSTEM", label: `SYSTEM (${counts.SYSTEM})` },
                { id: "AWAYMODE", label: `AWAYMODE (${counts.AWAYMODE})` },
                { id: "EXECUTION", label: `EXECUTION (${counts.EXECUTION})` },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  data-active={categoryFilter === tab.id}
                  onClick={() => setCategoryFilter(tab.id)}
                  className="slumber-segmented-item tnum"
                >
                  {tab.label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2">
          {!needsElevation && viewMode === "active" && (
            <>
              <span className="tnum text-[12px] text-[var(--text-muted)]">
                上次 {formatScanTime(data?.scanned_at_ms)}
              </span>
              <button
                type="button"
                onClick={() => setAutoPoll((v) => !v)}
                className="slumber-btn"
                style={
                  autoPoll
                    ? {
                        borderColor: "var(--accent-border)",
                        color: "var(--accent)",
                      }
                    : undefined
                }
              >
                {autoPoll ? (
                  <Pause className="h-3 w-3" />
                ) : (
                  <Play className="h-3 w-3" />
                )}
                {autoPoll ? "暂停 3s 轮询" : "开启轮询"}
              </button>
              <button
                type="button"
                onClick={() => {
                  void scanNow(true);
                  void loadOverrides();
                }}
                disabled={loading}
                className="slumber-btn"
              >
                <RefreshCw
                  className={`h-3 w-3 ${loading ? "animate-spin" : ""}`}
                />
                立即扫描
              </button>
            </>
          )}

          {!needsElevation && viewMode === "overrides" && (
            <button
              type="button"
              onClick={() => void loadOverrides()}
              disabled={overridesLoading}
              className="slumber-btn"
            >
              <RefreshCw
                className={`h-3 w-3 ${overridesLoading ? "animate-spin" : ""}`}
              />
              刷新规则
            </button>
          )}
        </div>
      </div>

      {/* 错误与操作反馈条 */}
      {error && (
        <div
          className="shrink-0 border-b px-4 py-2 text-[12px]"
          style={{
            borderColor: "var(--border-hairline)",
            backgroundColor: "var(--sem-rose-bg)",
            color: "var(--sem-rose)",
          }}
        >
          扫描电源请求失败：{error}
        </div>
      )}

      {overrideFeedback && (
        <div
          className="flex shrink-0 items-center justify-between gap-2 border-b px-4 py-1.5 text-[12px]"
          style={{
            borderColor: "var(--border-hairline)",
            backgroundColor:
              overrideFeedback.type === "ok"
                ? "var(--sem-green-bg)"
                : "var(--sem-rose-bg)",
            color:
              overrideFeedback.type === "ok"
                ? "var(--sem-green)"
                : "var(--sem-rose)",
          }}
        >
          <span className="inline-flex items-center gap-1.5">
            {overrideFeedback.type === "ok" && (
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
            )}
            {overrideFeedback.text}
          </span>
          <button
            type="button"
            onClick={() => setOverrideFeedback(null)}
            className="text-[12px] underline opacity-80 hover:opacity-100"
          >
            关闭
          </button>
        </div>
      )}

      {/* 主体区 */}
      {needsElevation ? (
        <div className="flex-1 overflow-y-auto p-4">
          <ElevationBanner
            title="防息屏雷达与电源锁忽略规则需要管理员权限"
            description="上方 Keep Awake 临时常亮已可直接使用；提权重启后即可每 3 秒扫描内核电源锁，并一键将顽固进程/驱动加入 powercfg /requestsoverride 忽略名单。"
            onRestart={onRestartAdmin}
          />

          <div
            className="mt-5 border-t"
            style={{ borderColor: "var(--border-hairline)" }}
          >
            <div className="section-title py-3">
              提权后将实时监控以下 4 个核心内核电源锁通道
            </div>
            <table className="w-full border-collapse text-left text-[13px]">
              <tbody>
                {CHANNEL_DOCS.map((ch) => (
                  <tr
                    key={ch.key}
                    className="border-t"
                    style={{ borderColor: "var(--border-subtle)" }}
                  >
                    <td className="font-code w-[130px] py-2.5 text-[12.5px] font-semibold text-[var(--text-primary)]">
                      {ch.key}
                    </td>
                    <td className="w-[150px] py-2.5 font-medium text-[var(--text-secondary)]">
                      {ch.label}
                    </td>
                    <td className="py-2.5 text-[var(--text-secondary)]">
                      {ch.desc}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div
            className="mt-5 grid grid-cols-1 gap-6 border-t pt-4 text-[13px] md:grid-cols-3"
            style={{ borderColor: "var(--border-hairline)" }}
          >
            <div>
              <div className="font-semibold text-[var(--text-primary)]">
                常见防息屏元凶
              </div>
              <p className="mt-1.5 text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
                浏览器后台视频/音频标签、音乐播放器、远程桌面客户端以及外接 USB 声卡驱动，常在不经意间长期持有 DISPLAY 或 SYSTEM 锁。
              </p>
            </div>
            <div>
              <div className="font-semibold text-[var(--text-primary)]">
                就地忽略与随时撤销
              </div>
              <p className="mt-1.5 text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
                对长期误报的音频驱动或后台程序，点击「忽略此锁」即可写入系统忽略规则，并可在「已忽略规则」视图中随时一键撤销。
              </p>
            </div>
            <div>
              <div className="font-semibold text-[var(--text-primary)]">
                免提权 Keep Awake
              </div>
              <p className="mt-1.5 text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
                需要临时挂机下载、编译或演示时，可直接使用顶部 Keep Awake 控制条，支持倒计时、拔电自动停与跟踪进程退出自动释放。
              </p>
            </div>
          </div>
        </div>
      ) : viewMode === "active" ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          {filteredItems.length === 0 ? (
            <div className="flex h-full min-h-[240px] flex-col items-center justify-center px-6 text-center">
              <div
                className="inline-flex items-center gap-2 text-[14px] font-semibold"
                style={{ color: "var(--sem-green)" }}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: "var(--sem-green)" }}
                />
                {counts.ALL === 0
                  ? "当前无活跃电源锁"
                  : `当前 ${categoryFilter} 通道无活跃电源锁`}
              </div>
              <p className="mt-2 max-w-md text-[13px] text-[var(--text-secondary)]">
                {counts.ALL === 0
                  ? "没有任何进程、音频流或硬件驱动正在阻止自动息屏与进入睡眠。"
                  : "可切换顶部通道筛选器查看其他分类的活跃请求。"}
              </p>
            </div>
          ) : (
            <table className="w-full border-collapse text-left text-[13px]">
              <thead
                className="sticky top-0 z-10 border-b text-[12px] font-medium text-[var(--text-muted)]"
                style={{
                  backgroundColor: "var(--bg-surface)",
                  borderColor: "var(--border-hairline)",
                }}
              >
                <tr>
                  <th className="w-[125px] py-2 pl-4 pr-2 font-medium">通道</th>
                  <th className="w-[95px] px-2 py-2 font-medium">类型</th>
                  <th className="px-2 py-2 font-medium">进程 / 驱动目标</th>
                  <th className="px-2 py-2 font-medium">阻止原因</th>
                  <th className="w-[110px] py-2 pl-2 pr-4 text-right font-medium">
                    操作
                  </th>
                </tr>
              </thead>
              <tbody>
                {filteredItems.map((item, idx) => {
                  const cat = item.category.toUpperCase();
                  const dotColor =
                    cat === "DISPLAY"
                      ? "var(--sem-amber)"
                      : cat === "SYSTEM"
                        ? "var(--sem-rose)"
                        : "var(--accent)";
                  const { callerType, targetName } = extractOverrideTarget(item);
                  const busyKey = `add:${callerType}:${targetName}:${cat}`;
                  const isBusy = overrideBusyKey === busyKey;

                  return (
                    <tr
                      key={`${item.category}-${item.target}-${idx}`}
                      className="border-b transition-colors hover:bg-[var(--bg-row-hover)]"
                      style={{ borderColor: "var(--border-subtle)" }}
                    >
                      <td className="font-code py-2.5 pl-4 pr-2 text-[12.5px] font-medium text-[var(--text-primary)]">
                        <span className="inline-flex items-center gap-2">
                          <span
                            className="h-1.5 w-1.5 rounded-full"
                            style={{ backgroundColor: dotColor }}
                          />
                          {cat}
                        </span>
                      </td>
                      <td className="font-code px-2 py-2.5 text-[12px] text-[var(--text-secondary)]">
                        {item.entry_type || "REQUEST"}
                      </td>
                      <td
                        className="font-code max-w-[340px] truncate px-2 py-2.5 text-[12.5px] text-[var(--text-primary)]"
                        title={item.target}
                      >
                        {item.target}
                      </td>
                      <td className="px-2 py-2.5 text-[var(--text-secondary)]">
                        {item.reason || "--"}
                      </td>
                      <td className="py-2 pl-2 pr-4 text-right">
                        <button
                          type="button"
                          onClick={() => void handleIgnoreRequest(item)}
                          disabled={overrideBusyKey !== null}
                          title={`将 ${callerType} "${targetName}" 的 ${cat} 请求加入忽略名单`}
                          className="slumber-btn !h-6 !px-2 !text-[12px]"
                        >
                          {isBusy ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Ban className="h-3 w-3" />
                          )}
                          忽略此锁
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      ) : (
        /* 已忽略规则视图 */
        <div className="min-h-0 flex-1 overflow-y-auto">
          {overridesLoading && overrides.length === 0 ? (
            <div className="flex h-full min-h-[220px] items-center justify-center gap-2 text-[13px] text-[var(--text-muted)]">
              <Loader2 className="h-4 w-4 animate-spin" />
              正在读取系统忽略规则...
            </div>
          ) : overrides.length === 0 ? (
            <div className="flex h-full min-h-[240px] flex-col items-center justify-center px-6 text-center">
              <div className="text-[14px] font-semibold text-[var(--text-primary)]">
                暂无已忽略的电源锁规则
              </div>
              <p className="mt-2 max-w-md text-[13px] text-[var(--text-secondary)]">
                系统当前未配置任何{" "}
                <span className="font-code text-[12.5px]">
                  powercfg /requestsoverride
                </span>{" "}
                忽略项；可在「活跃电源锁」列表中点击任意条目的「忽略此锁」快速添加。
              </p>
            </div>
          ) : (
            <table className="w-full border-collapse text-left text-[13px]">
              <thead
                className="sticky top-0 z-10 border-b text-[12px] font-medium text-[var(--text-muted)]"
                style={{
                  backgroundColor: "var(--bg-surface)",
                  borderColor: "var(--border-hairline)",
                }}
              >
                <tr>
                  <th className="w-[120px] py-2 pl-4 pr-2 font-medium">类型</th>
                  <th className="px-2 py-2 font-medium">目标进程 / 驱动 / 服务</th>
                  <th className="w-[240px] px-2 py-2 font-medium">忽略类别</th>
                  <th className="w-[115px] py-2 pl-2 pr-4 text-right font-medium">
                    操作
                  </th>
                </tr>
              </thead>
              <tbody>
                {overrides.map((rule, idx) => {
                  const busyKey = `rm:${rule.caller_type}:${rule.target}`;
                  const isBusy = overrideBusyKey === busyKey;
                  return (
                    <tr
                      key={`${rule.caller_type}-${rule.target}-${idx}`}
                      className="border-b transition-colors hover:bg-[var(--bg-row-hover)]"
                      style={{ borderColor: "var(--border-subtle)" }}
                    >
                      <td className="font-code py-2.5 pl-4 pr-2 text-[12.5px] font-medium text-[var(--text-secondary)]">
                        {rule.caller_type}
                      </td>
                      <td
                        className="font-code max-w-[400px] truncate px-2 py-2.5 text-[12.5px] text-[var(--text-primary)]"
                        title={rule.target}
                      >
                        {rule.target}
                      </td>
                      <td className="font-code px-2 py-2.5 text-[12px] text-[var(--text-secondary)]">
                        {rule.request_types.length > 0
                          ? rule.request_types.join(" · ")
                          : "--"}
                      </td>
                      <td className="py-2 pl-2 pr-4 text-right">
                        <button
                          type="button"
                          onClick={() => void handleRemoveOverride(rule)}
                          disabled={overrideBusyKey !== null}
                          className="slumber-btn !h-6 !px-2 !text-[12px]"
                        >
                          {isBusy ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Undo2 className="h-3 w-3" />
                          )}
                          撤销忽略
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}
