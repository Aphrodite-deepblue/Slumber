import { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Copy,
  Laptop,
  Loader2,
  Minus,
  Monitor,
  Moon,
  ShieldCheck,
  ShieldOff,
  Square,
  Sun,
  X,
} from "lucide-react";
import OverviewPage from "./pages/OverviewPage";
import SleepStudyPage from "./pages/SleepStudyPage";
import PowerRequestsPage from "./pages/PowerRequestsPage";
import AutomationPage from "./pages/AutomationPage";
import BatteryHealthPage from "./pages/BatteryHealthPage";
import {
  getDisplayRefreshState,
  getKeepAwakeStatus,
  getSystemContext,
  restartAsAdmin,
} from "./services/api";
import type {
  DisplayRefreshState,
  KeepAwakeStatus,
  NavTab,
  SystemContext,
  ThemeMode,
} from "./types/slumber";

const THEME_STORAGE_KEY = "slumber-theme";

interface NavItem {
  id: NavTab;
  label: string;
}

const NAV_ITEMS: NavItem[] = [
  { id: "overview", label: "总览" },
  { id: "sleep", label: "睡眠与唤醒" },
  { id: "requests", label: "防息屏雷达" },
  { id: "automation", label: "自动省电" },
  { id: "battery", label: "电池健康" },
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

function formatRemainingCompact(secs: number | null): string {
  if (secs === null || secs <= 0) return "";
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>("overview");
  const [mountedTabs, setMountedTabs] = useState<Record<NavTab, boolean>>({
    overview: true,
    sleep: false,
    requests: false,
    automation: false,
    battery: false,
  });

  const [theme, setTheme] = useState<ThemeMode>(() => {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    return saved === "light" ? "light" : "dark";
  });
  const [isMaximized, setIsMaximized] = useState(false);
  const [systemContext, setSystemContext] = useState<SystemContext | null>(
    null,
  );
  const [contextError, setContextError] = useState<string | null>(null);
  const [elevating, setElevating] = useState(false);
  const [elevationNotice, setElevationNotice] = useState<string | null>(null);

  const [displayState, setDisplayState] = useState<DisplayRefreshState | null>(
    null,
  );
  const [keepAwakeStatus, setKeepAwakeStatus] =
    useState<KeepAwakeStatus | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  }, [theme]);

  // 同步窗口最大化状态，供标题栏最大化/还原图标实时切换
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    try {
      const win = getCurrentWindow();
      win.isMaximized().then(setIsMaximized).catch(() => {});
      win
        .onResized(() => {
          win.isMaximized().then(setIsMaximized).catch(() => {});
        })
        .then((fn) => {
          unlisten = fn;
        })
        .catch(() => {});
    } catch {
      // 非 Tauri 浏览器预览兜底
    }
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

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

  // 轻量同步底部状态栏的当前刷新率、Keep Awake 状态与电源计划（兼容托盘菜单与插拔电自动切换）
  useEffect(() => {
    let cancelled = false;
    let timerId: number | null = null;
    let unlistenRuntime: (() => void) | undefined;

    const syncRuntime = async (refreshContext = false) => {
      const [dispRes, awakeRes, ctxRes] = await Promise.allSettled([
        getDisplayRefreshState(),
        getKeepAwakeStatus(),
        refreshContext ? getSystemContext() : Promise.resolve(null),
      ]);
      if (cancelled) return;

      if (dispRes.status === "fulfilled") {
        setDisplayState(dispRes.value);
      }
      if (ctxRes.status === "fulfilled" && ctxRes.value) {
        setSystemContext(ctxRes.value);
      }
      let nextInterval = 12000;
      if (awakeRes.status === "fulfilled") {
        setKeepAwakeStatus(awakeRes.value);
        if (awakeRes.value.active) {
          nextInterval = 5000;
        }
      }

      if (!cancelled) {
        if (timerId !== null) window.clearTimeout(timerId);
        timerId = window.setTimeout(() => {
          void syncRuntime(false);
        }, nextInterval);
      }
    };

    void syncRuntime(false);

    listen("slumber://runtime-changed", () => {
      if (!cancelled) {
        void syncRuntime(true);
      }
    })
      .then((fn) => {
        if (cancelled) fn();
        else unlistenRuntime = fn;
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
      if (unlistenRuntime) unlistenRuntime();
    };
  }, []);

  const handlePowerSchemeChange = useCallback((schemeName: string) => {
    setSystemContext((prev) =>
      prev ? { ...prev, active_power_scheme: schemeName } : prev,
    );
  }, []);

  const handleNavigate = useCallback((tab: NavTab) => {
    setActiveTab(tab);
    setMountedTabs((prev) => (prev[tab] ? prev : { ...prev, [tab]: true }));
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

  const handleQuickElevate = useCallback(() => {
    void handleRestartAdmin().catch(() => {});
  }, [handleRestartAdmin]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === "dark" ? "light" : "dark"));
  }, []);

  const handleMinimize = () => {
    void getCurrentWindow().minimize();
  };

  const handleToggleMaximize = () => {
    void getCurrentWindow().toggleMaximize();
  };

  const handleClose = () => {
    void getCurrentWindow().close();
  };

  const isElevated = systemContext?.is_elevated ?? false;
  const keepAwakeCountdown = formatRemainingCompact(
    keepAwakeStatus?.remaining_secs ?? null,
  );

  return (
    <div
      className="flex h-full w-full flex-col overflow-hidden border select-none"
      style={{
        backgroundColor: "var(--bg-chrome)",
        color: "var(--text-primary)",
        borderColor: isMaximized ? "transparent" : "var(--border-hairline)",
      }}
    >
      {/* 无边框一体化自定义标题栏 + 导航栏（42px，Fluent 2 清晰字号与字重） */}
      <header className="flex h-[42px] shrink-0 items-center justify-between">
        {/* 左：品牌微标 + 5 项水平导航 Tab */}
        <div className="flex h-full items-center pl-3.5">
          <div
            data-tauri-drag-region
            className="flex h-full items-center gap-2 pr-3.5"
          >
            <span
              data-tauri-drag-region
              className="flex h-5 w-5 items-center justify-center rounded-[5px]"
              style={{
                backgroundColor: "var(--accent-bg)",
                color: "var(--accent)",
              }}
            >
              <Moon className="pointer-events-none h-3.5 w-3.5" />
            </span>
            <span
              data-tauri-drag-region
              className="text-[13.5px] font-semibold tracking-tight text-[var(--text-primary)]"
            >
              {systemContext?.app_name || "Slumber"}
            </span>
          </div>

          <div
            className="mr-2 h-4 w-[1px]"
            style={{ backgroundColor: "var(--border-hairline)" }}
          />

          <nav className="flex h-full items-center gap-1">
            {NAV_ITEMS.map((item) => {
              const isActive = item.id === activeTab;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavigate(item.id)}
                  className="relative flex h-full cursor-pointer items-center px-3 text-[13px] transition-colors hover:text-[var(--text-primary)]"
                  style={{
                    color: isActive
                      ? "var(--text-primary)"
                      : "var(--text-secondary)",
                    fontWeight: isActive ? 600 : 500,
                  }}
                >
                  {item.label}
                  {isActive && (
                    <span
                      className="absolute right-2.5 bottom-0 left-2.5 h-[2px] rounded-full"
                      style={{ backgroundColor: "var(--accent)" }}
                    />
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* 中间弹性拖拽区（拖动移动窗口、双击最大化） */}
        <div
          data-tauri-drag-region
          onDoubleClick={handleToggleMaximize}
          className="h-full min-w-[32px] flex-1"
        />

        {/* 右：紧凑操作按钮 + 原生风格窗口控制（— □ ×） */}
        <div className="flex h-full items-center">
          <div className="flex items-center gap-1.5 pr-2">
            {!isElevated && (
              <button
                type="button"
                disabled={elevating}
                onClick={handleQuickElevate}
                className="slumber-btn"
                title="以管理员权限重启 Slumber，解锁电源锁治理、CPU 睿频与睡眠医生"
              >
                {elevating ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <ShieldOff
                    className="h-3 w-3"
                    style={{ color: "var(--sem-amber)" }}
                  />
                )}
                <span>{elevating ? "授权中..." : "管理员重启"}</span>
              </button>
            )}

            <button
              type="button"
              onClick={toggleTheme}
              title={theme === "dark" ? "切换至浅色模式" : "切换至深色模式"}
              className="slumber-btn !px-2"
              aria-label="切换主题"
            >
              {theme === "dark" ? (
                <Sun className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              ) : (
                <Moon className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              )}
            </button>
          </div>

          <div
            className="h-3.5 w-[1px]"
            style={{ backgroundColor: "var(--border-hairline)" }}
          />

          <div className="flex h-full items-center">
            <button
              type="button"
              onClick={handleMinimize}
              className="win-caption-btn"
              title="最小化"
              aria-label="最小化"
            >
              <Minus className="h-3.5 w-3.5" strokeWidth={1.6} />
            </button>
            <button
              type="button"
              onClick={handleToggleMaximize}
              className="win-caption-btn"
              title={isMaximized ? "还原" : "最大化"}
              aria-label={isMaximized ? "还原" : "最大化"}
            >
              {isMaximized ? (
                <Copy className="h-3 w-3 -scale-x-100" strokeWidth={1.6} />
              ) : (
                <Square className="h-3 w-3" strokeWidth={1.6} />
              )}
            </button>
            <button
              type="button"
              onClick={handleClose}
              className="win-caption-btn win-caption-btn-close"
              title="关闭"
              aria-label="关闭"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.7} />
            </button>
          </div>
        </div>
      </header>

      {/* 全局轻量内联异常通知 */}
      {(contextError || elevationNotice) && (
        <div className="px-2.5 pb-1.5">
          <div
            className="flex items-center justify-between gap-3 rounded-[5px] border px-3 py-1.5 text-[12px]"
            style={{
              backgroundColor: "var(--bg-canvas)",
              borderColor: "var(--border-hairline)",
              borderLeftWidth: "3px",
              borderLeftColor: contextError
                ? "var(--sem-rose)"
                : "var(--sem-amber)",
              color: "var(--text-primary)",
            }}
          >
            <span>
              {contextError
                ? `初始化系统上下文失败：${contextError}`
                : elevationNotice}
            </span>
            <button
              type="button"
              onClick={() => {
                setContextError(null);
                setElevationNotice(null);
              }}
              className="cursor-pointer rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              aria-label="关闭"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* 主工作区（Inset Layer 1 Canvas，保留 5 页面 Keep-Alive 保活切换） */}
      <main className="min-h-0 flex-1 px-2.5 pb-1.5">
        <div className="slumber-workspace flex h-full w-full flex-col overflow-hidden select-text">
          {mountedTabs.overview && (
            <div
              className={
                activeTab === "overview"
                  ? "flex h-full min-h-0 flex-col overflow-y-auto"
                  : "hidden"
              }
            >
              <OverviewPage
                isActive={activeTab === "overview"}
                theme={theme}
                systemContext={systemContext}
                onNavigate={handleNavigate}
                onRestartAdmin={handleQuickElevate}
                displayState={displayState}
                keepAwakeStatus={keepAwakeStatus}
                onRefreshRateChange={setDisplayState}
                onKeepAwakeChange={setKeepAwakeStatus}
              />
            </div>
          )}

          {mountedTabs.sleep && (
            <div
              className={
                activeTab === "sleep"
                  ? "flex h-full min-h-0 flex-col overflow-hidden"
                  : "hidden"
              }
            >
              <SleepStudyPage
                theme={theme}
                isElevated={isElevated}
                onRestartAdmin={handleRestartAdmin}
              />
            </div>
          )}

          {mountedTabs.requests && (
            <div
              className={
                activeTab === "requests"
                  ? "flex h-full min-h-0 flex-col overflow-hidden"
                  : "hidden"
              }
            >
              <PowerRequestsPage
                isActive={activeTab === "requests"}
                theme={theme}
                isElevated={isElevated}
                onRestartAdmin={handleRestartAdmin}
                onKeepAwakeChange={setKeepAwakeStatus}
              />
            </div>
          )}

          {mountedTabs.automation && (
            <div
              className={
                activeTab === "automation"
                  ? "flex h-full min-h-0 flex-col overflow-y-auto"
                  : "hidden"
              }
            >
              <AutomationPage
                theme={theme}
                isElevated={isElevated}
                onRestartAdmin={handleRestartAdmin}
                onRefreshRateChange={setDisplayState}
                onPowerSchemeChange={handlePowerSchemeChange}
              />
            </div>
          )}

          {mountedTabs.battery && (
            <div
              className={
                activeTab === "battery"
                  ? "flex h-full min-h-0 flex-col overflow-y-auto"
                  : "hidden"
              }
            >
              <BatteryHealthPage theme={theme} />
            </div>
          )}
        </div>
      </main>

      {/* 底部 28px 原生状态栏（12px 清晰可读） */}
      <footer
        className="flex h-[28px] shrink-0 items-center justify-between px-3.5 text-[12px]"
        style={{ color: "var(--text-muted)" }}
      >
        <div className="flex items-center gap-3.5 overflow-hidden">
          <span className="tnum font-medium text-[var(--text-secondary)]">
            v{systemContext?.version || "0.2.0"}
          </span>
          <span className="inline-flex items-center gap-1.5 truncate">
            <Laptop className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate text-[var(--text-secondary)]">
              {systemContext?.device_model || "识别设备中..."}
            </span>
          </span>
          <span className="hidden sm:inline">
            电源计划：{systemContext?.active_power_scheme || "--"}
          </span>
          <span className="hidden md:inline">
            待机引擎：{formatSleepBadge(systemContext)}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-3.5">
          {keepAwakeStatus?.active && (
            <button
              type="button"
              onClick={() => handleNavigate("requests")}
              className="tnum inline-flex cursor-pointer items-center gap-1.5 font-medium transition-opacity hover:opacity-80"
              style={{ color: "var(--sem-amber)" }}
              title="Keep Awake 临时常亮运行中，点击前往防息屏雷达管理"
            >
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: "var(--sem-amber)" }}
              />
              <span>
                常亮中
                {keepAwakeCountdown ? ` ${keepAwakeCountdown}` : ""}
              </span>
            </button>
          )}

          {displayState && (
            <button
              type="button"
              onClick={() => handleNavigate("automation")}
              className="tnum inline-flex cursor-pointer items-center gap-1 text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
              title={`当前主显示器：${displayState.width}×${displayState.height} @ ${displayState.current_hz}Hz，点击前往自动省电调整`}
            >
              <Monitor className="h-3 w-3" />
              <span>{displayState.current_hz}Hz</span>
            </button>
          )}

          {activeTab === "overview" && (
            <span className="tnum inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: "var(--sem-green)" }}
              />
              每 2 秒更新
            </span>
          )}

          <span className="inline-flex items-center gap-1">
            {isElevated ? (
              <>
                <ShieldCheck
                  className="h-3.5 w-3.5"
                  style={{ color: "var(--sem-green)" }}
                />
                <span className="font-medium text-[var(--text-secondary)]">
                  管理员权限
                </span>
              </>
            ) : (
              <span>标准用户</span>
            )}
          </span>
        </div>
      </footer>
    </div>
  );
}
