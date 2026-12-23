import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  Cpu,
  Monitor,
  Moon,
  Pause,
  Play,
  Radio,
  RefreshCw,
  ShieldAlert,
  Terminal,
} from "lucide-react";
import ElevationBanner from "../components/ElevationBanner";
import { getPowerRequests } from "../services/api";
import type { PowerRequestItem, PowerRequestsData } from "../types/slumber";

export interface PowerRequestsPageProps {
  isActive: boolean;
  isElevated: boolean;
  onRestartAdmin: () => void;
}

interface CategoryMeta {
  key: string;
  title: string;
  subtitle: string;
  icon: typeof Monitor;
  accentClass: string;
}

const PRIMARY_CATEGORIES: CategoryMeta[] = [
  {
    key: "DISPLAY",
    title: "DISPLAY · 阻止自动息屏",
    subtitle: "视频播放、会议共享或全屏应用通常会持有显示电源锁",
    icon: Monitor,
    accentClass: "text-amber-500 bg-amber-500/15",
  },
  {
    key: "SYSTEM",
    title: "SYSTEM · 阻止系统睡眠",
    subtitle: "音频播放、文件下载、备份任务或驱动会阻止进入睡眠",
    icon: Moon,
    accentClass: "text-rose-500 bg-rose-500/15",
  },
  {
    key: "AWAYMODE",
    title: "AWAYMODE · 离开模式",
    subtitle: "允许黑屏但保持主机在后台继续执行录制/媒体任务",
    icon: Radio,
    accentClass: "text-indigo-400 bg-indigo-500/15",
  },
  {
    key: "EXECUTION",
    title: "EXECUTION · 后台执行锁",
    subtitle: "防止现代待机或挂起状态中断关键后台进程执行",
    icon: Cpu,
    accentClass: "text-cyan-500 bg-cyan-500/15",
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

export default function PowerRequestsPage({
  isActive,
  isElevated,
  onRestartAdmin,
}: PowerRequestsPageProps) {
  const [data, setData] = useState<PowerRequestsData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [autoPoll, setAutoPoll] = useState(true);
  const seqRef = useRef(0);
  const hasLoadedRef = useRef(false);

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

  // 仅在当前页面可见且已提权时执行链式 3 秒静默轮询（杜绝叠栈与按钮闪烁）
  useEffect(() => {
    if (!isActive || !isElevated) return;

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
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
    };
  }, [isActive, isElevated, autoPoll, scanNow]);

  const grouped = useMemo(() => {
    const map = new Map<string, PowerRequestItem[]>();
    for (const cat of PRIMARY_CATEGORIES) {
      map.set(cat.key, []);
    }
    const others: PowerRequestItem[] = [];

    for (const item of data?.items ?? []) {
      const key = item.category.toUpperCase();
      if (map.has(key)) {
        map.get(key)!.push(item);
      } else {
        others.push(item);
      }
    }
    return { map, others };
  }, [data]);

  const needsElevation = !isElevated || Boolean(data?.requires_elevation);
  const totalCount = data?.items?.length ?? 0;

  return (
    <div className="space-y-5 pb-6">
      {/* 顶部控制栏 */}
      <div className="slumber-card flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500/15 text-amber-500">
            <ShieldAlert className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                实时电源锁监控（powercfg /requests）
              </h2>
              {!needsElevation && autoPoll && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-500">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
                  每 3 秒自动扫描
                </span>
              )}
            </div>
            <p className="text-xs text-[var(--text-muted)]">
              快速定位导致电脑无法自动息屏或无法进入睡眠的进程、音频流与硬件驱动
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!needsElevation && (
            <>
              <span className="mr-1 font-mono text-xs tabular-nums text-[var(--text-muted)]">
                上次扫描 {formatScanTime(data?.scanned_at_ms)}
              </span>
              <button
                type="button"
                onClick={() => setAutoPoll((v) => !v)}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                  autoPoll
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-500"
                    : "border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                }`}
              >
                {autoPoll ? (
                  <Pause className="h-3.5 w-3.5" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
                {autoPoll ? "暂停轮询" : "开启 3s 轮询"}
              </button>
              <button
                type="button"
                onClick={() => void scanNow(true)}
                disabled={loading}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-surface-hover)] disabled:opacity-60"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
                />
                立即扫描
              </button>
            </>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-500">
          扫描电源请求失败：{error}
        </div>
      )}

      {/* 未提权降级体验 */}
      {needsElevation ? (
        <div className="space-y-4">
          <ElevationBanner
            title="防息屏雷达需要管理员权限"
            description="Windows 限制标准权限进程调用 powercfg /requests 读取内核级电源锁。点击右侧按钮触发 UAC 提权重启后，即可每 3 秒实时监控所有阻止息屏与睡眠的进程、驱动及音频流。"
            onRestart={onRestartAdmin}
          />

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {PRIMARY_CATEGORIES.map((cat) => {
              const Icon = cat.icon;
              return (
                <div
                  key={cat.key}
                  className="slumber-card p-5 opacity-75"
                >
                  <div className="flex items-center gap-3">
                    <div
                      className={`flex h-9 w-9 items-center justify-center rounded-xl ${cat.accentClass}`}
                    >
                      <Icon className="h-4 w-4" />
                    </div>
                    <div>
                      <div className="text-sm font-semibold text-[var(--text-primary)]">
                        {cat.title}
                      </div>
                      <div className="mt-0.5 text-xs text-[var(--text-muted)]">
                        {cat.subtitle}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <>
          {/* 状态总览横幅 */}
          {totalCount === 0 ? (
            <div className="slumber-card flex items-center gap-3.5 border-emerald-500/30 bg-emerald-500/[0.07] p-5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-500">
                <CheckCircle2 className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-emerald-500">
                  当前无程序阻止息屏或睡眠
                </h3>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  所有 4 个核心电源请求通道均为空闲，系统将严格按照电源计划自动熄屏和休眠。
                </p>
              </div>
            </div>
          ) : (
            <div className="slumber-card flex items-center justify-between gap-3.5 border-amber-500/30 bg-amber-500/[0.07] p-4">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-500">
                  <ShieldAlert className="h-4 w-4" />
                </div>
                <div>
                  <div className="text-sm font-semibold text-[var(--text-primary)]">
                    检测到{" "}
                    <span className="font-mono tabular-nums text-amber-500">
                      {totalCount}
                    </span>{" "}
                    个活跃电源锁
                  </div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    以下进程或驱动当前正在阻止系统进入空闲状态，关闭对应应用或停止音频流后会自动释放。
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 四大分组卡片 */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {PRIMARY_CATEGORIES.map((cat) => {
              const Icon = cat.icon;
              const items = grouped.map.get(cat.key) ?? [];
              const hasItems = items.length > 0;

              return (
                <div key={cat.key} className="slumber-card flex flex-col p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${cat.accentClass}`}
                      >
                        <Icon className="h-4 w-4" />
                      </div>
                      <div>
                        <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                          {cat.title}
                        </h3>
                        <p className="text-[11px] text-[var(--text-muted)]">
                          {cat.subtitle}
                        </p>
                      </div>
                    </div>

                    <span
                      className={`shrink-0 rounded-full px-2.5 py-0.5 font-mono text-xs font-semibold tabular-nums ${
                        hasItems
                          ? "bg-amber-500/15 text-amber-500"
                          : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"
                      }`}
                    >
                      {items.length}
                    </span>
                  </div>

                  <div className="mt-4 flex-1">
                    {!hasItems ? (
                      <div className="rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--bg-subtle)]/50 px-3.5 py-4 text-center text-xs text-[var(--text-muted)]">
                        无活跃请求
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {items.map((item, idx) => (
                          <div
                            key={`${item.target}-${idx}`}
                            className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3"
                          >
                            <div className="flex items-center gap-2">
                              <span className="shrink-0 rounded bg-indigo-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-indigo-400">
                                {item.entry_type || "REQUEST"}
                              </span>
                              <span
                                className="truncate font-mono text-xs font-semibold text-[var(--text-primary)]"
                                title={item.target}
                              >
                                {item.target}
                              </span>
                            </div>
                            {item.reason && (
                              <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                                {item.reason}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* 其他额外类别（PERFBOOST / ACTIVELOCKSCREEN 等） */}
          {grouped.others.length > 0 && (
            <div className="slumber-card p-5">
              <div className="mb-3 flex items-center gap-2.5">
                <Terminal className="h-4 w-4 text-[var(--text-secondary)]" />
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                  其他系统电源请求 ({grouped.others.length})
                </h3>
              </div>
              <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                {grouped.others.map((item, idx) => (
                  <div
                    key={`${item.category}-${item.target}-${idx}`}
                    className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3"
                  >
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-zinc-500/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--text-secondary)]">
                        {item.category}
                      </span>
                      <span className="rounded bg-indigo-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-indigo-400">
                        {item.entry_type}
                      </span>
                      <span className="truncate font-mono text-xs font-medium text-[var(--text-primary)]">
                        {item.target}
                      </span>
                    </div>
                    {item.reason && (
                      <p className="mt-1.5 text-xs text-[var(--text-secondary)]">
                        {item.reason}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {data?.raw_notice && (
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-2.5 text-xs text-[var(--text-muted)]">
              {data.raw_notice}
            </div>
          )}
        </>
      )}
    </div>
  );
}
