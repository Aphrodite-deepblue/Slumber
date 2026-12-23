import { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  BatteryCharging,
  Laptop,
  Loader2,
  Moon,
  ShieldAlert,
  ShieldCheck,
  Sun,
  X,
} from "lucide-react";
import OverviewPage, { type NavTab } from "./pages/OverviewPage";
import SleepStudyPage from "./pages/SleepStudyPage";
import PowerRequestsPage from "./pages/PowerRequestsPage";
import BatteryHealthPage from "./pages/BatteryHealthPage";
import { getSystemContext, restartAsAdmin } from "./services/api";
import type { SystemContext, ThemeMode } from "./types/slumber";

const THEME_STORAGE_KEY = "slumber-theme";

interface NavItem {
  id: NavTab;
  label: string;
  subtitle: string;
  icon: typeof Activity;
}

const NAV_ITEMS: NavItem[] = [
  {
    id: "overview",
    label: "总览仪表盘",
    subtitle: "实时电量、充放电功耗曲线与系统电源速报",
    icon: Activity,
  },
  {
    id: "sleep",
    label: "睡眠与唤醒诊断",
    subtitle: "S0ix / S3 双模睡眠时间轴、掉电分析与唤醒元凶排查",
    icon: Moon,
  },
  {
    id: "requests",
    label: "防息屏雷达",
    subtitle: "实时扫描阻止自动息屏与进入睡眠的进程与驱动",
    icon: ShieldAlert,
  },
  {
    id: "battery",
    label: "电池健康趋势",
    subtitle: "硬件档案、全量历史容量衰减曲线与近 7 天使用趋势",
    icon: BatteryCharging,
  },
];

function formatSleepBadge(ctx: SystemContext | null): string {
  if (!ctx) return "检测中";
  const m = ctx.sleep_mode.toLowerCase();
  if (m.includes("s0") || m.includes("modern") || ctx.supports_s0ix) {
    return "Modern Standby (S0ix)";
  }
  if (m.includes("s3") || ctx.supports_s3) {
    return "传统待机 (S3)";
  }
  return ctx.sleep_mode || "未知模式";
}

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>("overview");
  // 保活已访问过的页面，切页瞬间响应且不丢失实时功耗曲线和已加载的诊断报告
  const [mountedTabs, setMountedTabs] = useState<Record<NavTab, boolean>>({
    overview: true,
    sleep: false,
    requests: false,
    battery: false,
  });

  const [theme, setTheme] = useState<ThemeMode>(() => {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    return saved === "light" ? "light" : "dark";
  });
  const [systemContext, setSystemContext] = useState<SystemContext | null>(
    null,
  );
  const [contextError, setContextError] = useState<string | null>(null);
  const [elevating, setElevating] = useState(false);
  const [elevationNotice, setElevationNotice] = useState<string | null>(null);
  const mainScrollRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  }, [theme]);

  useEffect(() => {
    let active = true;
    getSystemContext()
      .then((ctx) => {
        if (active) {
          setSystemContext(ctx);
          setContextError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setContextError(err instanceof Error ? err.message : String(err));
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const handleNavigate = useCallback((tab: NavTab) => {
    setActiveTab(tab);
    setMountedTabs((prev) => (prev[tab] ? prev : { ...prev, [tab]: true }));
    if (mainScrollRef.current) {
      mainScrollRef.current.scrollTo({ top: 0, behavior: "instant" });
    }
  }, []);

  const handleRestartAdmin = useCallback(async () => {
    if (elevating) return;
    setElevating(true);
    setElevationNotice(null);
    try {
      await restartAsAdmin();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setElevationNotice(msg);
      throw err;
    } finally {
      setElevating(false);
    }
  }, [elevating]);

  const handleSidebarElevate = useCallback(() => {
    void handleRestartAdmin().catch(() => {
      // 错误已通过 elevationNotice 友好展示，避免 Unhandled Rejection
    });
  }, [handleRestartAdmin]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === "dark" ? "light" : "dark"));
  }, []);

  const currentNav =
    NAV_ITEMS.find((item) => item.id === activeTab) ?? NAV_ITEMS[0];
  const isElevated = systemContext?.is_elevated ?? false;

  return (
    <div className="flex h-full w-full overflow-hidden bg-[var(--bg-app)] text-[var(--text-primary)]">
      {/* 左侧导航栏 */}
      <aside className="flex w-60 shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-4">
        <div className="mb-7 flex items-center gap-3 px-2 pt-1">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-indigo-500/30 bg-indigo-500/15 text-indigo-400 shadow-sm">
            <Moon className="h-4 w-4" />
          </div>
          <div>
            <div className="text-sm font-bold tracking-tight text-[var(--text-primary)]">
              {systemContext?.app_name || "Slumber"}
            </div>
            <div className="text-[11px] text-[var(--text-muted)]">
              Windows 电源与睡眠诊断
            </div>
          </div>
        </div>

        <nav className="space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = item.id === activeTab;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavigate(item.id)}
                className={`flex w-full cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left text-sm font-medium transition ${
                  isActive
                    ? "border-[var(--accent-border)] bg-[var(--accent-bg)] text-[var(--accent-text)]"
                    : "border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* 底部系统状态卡片 */}
        <div className="mt-auto space-y-2.5">
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3 text-xs">
            <div className="flex items-center gap-2 text-[var(--text-primary)]">
              <Laptop className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
              <span
                className="truncate font-semibold"
                title={systemContext?.device_model || "Windows 设备"}
              >
                {systemContext?.device_model || "正在识别设备..."}
              </span>
            </div>

            <div className="mt-2 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
              <span className="font-mono tabular-nums">
                v{systemContext?.version || "0.1.0"}
              </span>
              <span className="truncate text-indigo-400">
                {formatSleepBadge(systemContext)}
              </span>
            </div>

            <div className="mt-2.5 border-t border-[var(--border-subtle)] pt-2.5">
              {isElevated ? (
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-emerald-500">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  管理员权限运行
                </div>
              ) : (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-amber-500">
                    标准权限运行
                  </span>
                  <button
                    type="button"
                    disabled={elevating}
                    onClick={handleSidebarElevate}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-500 transition hover:bg-amber-500/25 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {elevating && <Loader2 className="h-2.5 w-2.5 animate-spin" />}
                    {elevating ? "授权中" : "提权"}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </aside>

      {/* 右侧主区域 */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* 顶栏 */}
        <header className="flex h-16 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-topbar)] px-6 backdrop-blur-md">
          <div className="min-w-0">
            <h1 className="truncate text-base font-semibold tracking-tight text-[var(--text-primary)]">
              {currentNav.label}
            </h1>
            <p className="truncate text-xs text-[var(--text-muted)]">
              {currentNav.subtitle}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            {systemContext && (
              <span className="hidden rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-1 text-xs font-medium text-[var(--text-secondary)] sm:inline-flex">
                {formatSleepBadge(systemContext)}
              </span>
            )}

            <button
              type="button"
              onClick={toggleTheme}
              title={theme === "dark" ? "切换至浅色主题" : "切换至深色主题"}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)]"
            >
              {theme === "dark" ? (
                <>
                  <Sun className="h-3.5 w-3.5 text-amber-400" />
                  浅色
                </>
              ) : (
                <>
                  <Moon className="h-3.5 w-3.5 text-indigo-500" />
                  深色
                </>
              )}
            </button>
          </div>
        </header>

        {/* 内容滚动区（Keep-Alive 保活，切页瞬间响应不丢状态） */}
        <main ref={mainScrollRef} className="flex-1 overflow-y-auto px-6 pt-5">
          {contextError && (
            <div className="mb-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-500">
              初始化系统上下文失败：{contextError}
            </div>
          )}

          {elevationNotice && (
            <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-500">
              <span>{elevationNotice}</span>
              <button
                type="button"
                onClick={() => setElevationNotice(null)}
                className="cursor-pointer rounded p-0.5 transition hover:bg-amber-500/20"
                aria-label="关闭提示"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {mountedTabs.overview && (
            <div className={activeTab === "overview" ? "block" : "hidden"}>
              <OverviewPage
                isActive={activeTab === "overview"}
                theme={theme}
                systemContext={systemContext}
                onNavigate={handleNavigate}
                onRestartAdmin={handleSidebarElevate}
              />
            </div>
          )}

          {mountedTabs.sleep && (
            <div className={activeTab === "sleep" ? "block" : "hidden"}>
              <SleepStudyPage
                theme={theme}
                isElevated={isElevated}
                onRestartAdmin={handleRestartAdmin}
              />
            </div>
          )}

          {mountedTabs.requests && (
            <div className={activeTab === "requests" ? "block" : "hidden"}>
              <PowerRequestsPage
                isActive={activeTab === "requests"}
                isElevated={isElevated}
                onRestartAdmin={handleRestartAdmin}
              />
            </div>
          )}

          {mountedTabs.battery && (
            <div className={activeTab === "battery" ? "block" : "hidden"}>
              <BatteryHealthPage theme={theme} />
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
