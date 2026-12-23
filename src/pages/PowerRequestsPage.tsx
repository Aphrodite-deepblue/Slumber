import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pause, Play, RefreshCw } from "lucide-react";
import ElevationBanner from "../components/ElevationBanner";
import { getPowerRequests } from "../services/api";
import type { PowerRequestsData } from "../types/slumber";

export interface PowerRequestsPageProps {
  isActive: boolean;
  isElevated: boolean;
  onRestartAdmin: () => void;
}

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

export default function PowerRequestsPage({
  isActive,
  isElevated,
  onRestartAdmin,
}: PowerRequestsPageProps) {
  const [data, setData] = useState<PowerRequestsData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [autoPoll, setAutoPoll] = useState(true);
  const [categoryFilter, setCategoryFilter] = useState<string>("ALL");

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
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [isActive, isElevated, autoPoll, scanNow]);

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

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* 顶部紧凑 38px 控制条 */}
      <div
        className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3.5 py-1.5"
        style={{ borderColor: "var(--border-hairline)" }}
      >
        <div className="flex flex-wrap items-center gap-2">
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
        </div>

        <div className="flex items-center gap-2">
          {!needsElevation && (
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
                onClick={() => void scanNow(true)}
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
        </div>
      </div>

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

      {/* 主体区 */}
      {needsElevation ? (
        <div className="flex-1 overflow-y-auto p-4">
          <ElevationBanner
            title="防息屏雷达需要管理员权限"
            description="Windows 限制标准权限进程调用 powercfg /requests 读取内核电源锁。提权重启后即可每 3 秒实时扫描所有阻止自动息屏或睡眠的进程、音频流与驱动。"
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
                无感权限降级
              </div>
              <p className="mt-1.5 text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
                平时以标准权限启动可满足电池功耗、健康衰减与 S3 睡眠日志诊断；仅在排查无法息屏或读取 Modern Standby 报告时才需提权。
              </p>
            </div>
            <div>
              <div className="font-semibold text-[var(--text-primary)]">
                快速解除电源锁
              </div>
              <p className="mt-1.5 text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
                提权扫描定位到具体进程或驱动后，关闭对应软件窗口或静音网页标签，雷达将在 3 秒内自动确认锁已释放。
              </p>
            </div>
          </div>
        </div>
      ) : (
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
                  <th className="w-[130px] py-2 pl-4 pr-2 font-medium">
                    通道
                  </th>
                  <th className="w-[100px] px-2 py-2 font-medium">类型</th>
                  <th className="px-2 py-2 font-medium">进程 / 驱动目标</th>
                  <th className="py-2 pl-2 pr-4 font-medium">阻止原因</th>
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
                        className="font-code max-w-[380px] truncate px-2 py-2.5 text-[12.5px] text-[var(--text-primary)]"
                        title={item.target}
                      >
                        {item.target}
                      </td>
                      <td className="py-2.5 pl-2 pr-4 text-[var(--text-secondary)]">
                        {item.reason || "--"}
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
