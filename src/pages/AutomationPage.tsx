import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  Check,
  Loader2,
  Monitor,
  Play,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";
import {
  getAutomationConfig,
  getAutostartEnabled,
  getCpuBoostState,
  getDisplayRefreshState,
  getLiveBattery,
  listPowerSchemes,
  saveAutomationConfig,
  setActivePowerScheme,
  setAutostartEnabled,
  setCpuBoostMode,
  setDisplayRefreshRate,
} from "../services/api";
import type {
  AutomationConfig,
  CpuBoostState,
  DisplayRefreshState,
  PolicyOption,
  PowerSchemeInfo,
  ThemeMode,
} from "../types/slumber";

export interface AutomationPageProps {
  theme: ThemeMode;
  isElevated: boolean;
  onRestartAdmin: () => Promise<void> | void;
  onRefreshRateChange?: (state: DisplayRefreshState) => void;
  onPowerSchemeChange?: (schemeName: string) => void;
}

const DEFAULT_CONFIG: AutomationConfig = {
  auto_refresh_enabled: false,
  ac_refresh_hz: 0,
  dc_refresh_hz: 60,
  skip_refresh_in_fullscreen: true,
  auto_scheme_enabled: false,
  ac_scheme_guid: null,
  dc_scheme_guid: null,
  close_to_tray: true,
  start_minimized: false,
  sleep_drain_alert_enabled: true,
  sleep_drain_alert_threshold_pct_per_hr: 3.0,
  charger_underpower_alert_enabled: true,
};

const FALLBACK_BOOST_MODES: PolicyOption[] = [
  { index: 0, label: "已禁用（省电静音）" },
  { index: 1, label: "已启用" },
  { index: 2, label: "高性能" },
  { index: 3, label: "高效率" },
  { index: 4, label: "高性能高效率" },
  { index: 5, label: "积极且有保障" },
  { index: 6, label: "高效积极有保障" },
];

const DRAIN_THRESHOLDS = [1.5, 2.5, 3.0, 5.0];

interface FluentToggleProps {
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
  label: string;
  theme: ThemeMode;
}

function FluentToggle({
  checked,
  disabled,
  onChange,
  label,
  theme,
}: FluentToggleProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="relative inline-flex h-[20px] w-[36px] shrink-0 cursor-pointer items-center rounded-full border transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50"
      style={{
        backgroundColor: checked ? "var(--accent)" : "var(--bg-control)",
        borderColor: checked ? "transparent" : "var(--border-strong)",
      }}
    >
      <span
        className="pointer-events-none block h-[12px] w-[12px] rounded-full transition-transform duration-150"
        style={{
          transform: checked ? "translateX(19px)" : "translateX(3px)",
          backgroundColor: checked
            ? theme === "light"
              ? "#ffffff"
              : "#0b0c0e"
            : "var(--text-secondary)",
        }}
      />
    </button>
  );
}

function pickRecommendedDcHz(supported: number[]): number {
  if (supported.length === 0) return 60;
  if (supported.includes(60)) return 60;
  const near60 = supported.find((hz) => hz >= 59 && hz <= 61);
  if (near60 !== undefined) return near60;
  return supported[0];
}

function pickRecommendedAcHz(supported: number[], currentHz: number): number {
  if (supported.length === 0) return currentHz || 60;
  return supported[supported.length - 1];
}

function formatClock(date: Date): string {
  return date.toLocaleTimeString("zh-CN", {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export default function AutomationPage({
  theme,
  isElevated,
  onRestartAdmin,
  onRefreshRateChange,
  onPowerSchemeChange,
}: AutomationPageProps) {
  const [config, setConfig] = useState<AutomationConfig>(DEFAULT_CONFIG);
  const [displayState, setDisplayState] = useState<DisplayRefreshState | null>(
    null,
  );
  const [schemes, setSchemes] = useState<PowerSchemeInfo[]>([]);
  const [cpuBoost, setCpuBoost] = useState<CpuBoostState | null>(null);
  const [autostart, setAutostart] = useState<boolean>(false);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);
  const [switchingHz, setSwitchingHz] = useState<number | null>(null);
  const [switchingScheme, setSwitchingScheme] = useState<string | null>(null);
  const [updatingBoost, setUpdatingBoost] = useState(false);
  const [updatingAutostart, setUpdatingAutostart] = useState(false);
  const [applyingNow, setApplyingNow] = useState(false);

  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const saveSeqRef = useRef(0);

  const flashStatus = useCallback((msg: string) => {
    setStatusMessage(`${msg} · ${formatClock(new Date())}`);
  }, []);

  const loadAll = useCallback(
    async (isInitial: boolean) => {
      if (isInitial) setLoading(true);
      else setRefreshing(true);

      const errors: string[] = [];

      const [cfgRes, dispRes, schemeRes, boostRes, autoRes] =
        await Promise.allSettled([
          getAutomationConfig(),
          getDisplayRefreshState(),
          listPowerSchemes(),
          getCpuBoostState(),
          getAutostartEnabled(),
        ]);

      let loadedDisp: DisplayRefreshState | null = null;
      if (dispRes.status === "fulfilled") {
        loadedDisp = dispRes.value;
        setDisplayState(dispRes.value);
        onRefreshRateChange?.(dispRes.value);
      } else {
        errors.push(`显示器状态：${String(dispRes.reason)}`);
      }

      if (cfgRes.status === "fulfilled") {
        const raw = cfgRes.value;
        const supported = loadedDisp?.supported_hz ?? [];
        const normalized: AutomationConfig = {
          ...DEFAULT_CONFIG,
          ...raw,
          ac_refresh_hz:
            raw.ac_refresh_hz > 0
              ? raw.ac_refresh_hz
              : pickRecommendedAcHz(supported, loadedDisp?.current_hz ?? 60),
          dc_refresh_hz:
            raw.dc_refresh_hz > 0
              ? raw.dc_refresh_hz
              : pickRecommendedDcHz(supported),
        };
        setConfig(normalized);
      } else {
        errors.push(`自动化配置：${String(cfgRes.reason)}`);
      }

      if (schemeRes.status === "fulfilled") {
        setSchemes(schemeRes.value);
      } else {
        errors.push(`电源计划：${String(schemeRes.reason)}`);
      }

      if (boostRes.status === "fulfilled") {
        setCpuBoost(boostRes.value);
      } else {
        errors.push(`CPU 睿频状态：${String(boostRes.reason)}`);
      }

      if (autoRes.status === "fulfilled") {
        setAutostart(autoRes.value);
      } else {
        errors.push(`开机自启：${String(autoRes.reason)}`);
      }

      setErrorBanner(errors.length > 0 ? errors.join("；") : null);
      if (isInitial) setLoading(false);
      else setRefreshing(false);
    },
    [onRefreshRateChange],
  );

  useEffect(() => {
    void loadAll(true);

    let cancelled = false;
    let unlisten: (() => void) | undefined;
    listen("slumber://runtime-changed", () => {
      if (!cancelled) void loadAll(false);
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
  }, [loadAll]);

  const persistConfig = useCallback(
    async (next: AutomationConfig, successLabel = "配置已保存") => {
      const prev = config;
      setConfig(next);
      setErrorBanner(null);
      const seq = ++saveSeqRef.current;
      setSavingConfig(true);
      try {
        await saveAutomationConfig(next);
        if (seq === saveSeqRef.current) {
          flashStatus(successLabel);
        }
      } catch (err) {
        if (seq === saveSeqRef.current) {
          setConfig(prev);
          setErrorBanner(
            `保存配置失败：${err instanceof Error ? err.message : String(err)}`,
          );
        }
      } finally {
        if (seq === saveSeqRef.current) {
          setSavingConfig(false);
        }
      }
    },
    [config, flashStatus],
  );

  const handleManualHzChange = useCallback(
    async (hz: number) => {
      if (switchingHz !== null || displayState?.current_hz === hz) return;
      setSwitchingHz(hz);
      setErrorBanner(null);
      try {
        const updated = await setDisplayRefreshRate(hz);
        setDisplayState(updated);
        onRefreshRateChange?.(updated);
        flashStatus(`已切换至 ${updated.current_hz} Hz`);
      } catch (err) {
        setErrorBanner(
          `切换刷新率失败：${err instanceof Error ? err.message : String(err)}`,
        );
      } finally {
        setSwitchingHz(null);
      }
    },
    [displayState?.current_hz, flashStatus, onRefreshRateChange, switchingHz],
  );

  const handleBoostChange = useCallback(
    async (target: "ac" | "dc", value: number) => {
      if (updatingBoost) return;
      setUpdatingBoost(true);
      setErrorBanner(null);
      try {
        const updated = await setCpuBoostMode(
          target === "ac" ? value : null,
          target === "dc" ? value : null,
        );
        setCpuBoost(updated);
        flashStatus(
          target === "ac"
            ? `已更新插电睿频为「${updated.ac_label}」`
            : `已更新拔电睿频为「${updated.dc_label}」`,
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setErrorBanner(
          !isElevated
            ? `修改 CPU 睿频需要管理员权限（${msg}），请点击上方「管理员重启」。`
            : `更新 CPU 睿频失败：${msg}`,
        );
      } finally {
        setUpdatingBoost(false);
      }
    },
    [flashStatus, isElevated, updatingBoost],
  );

  const handleSwitchScheme = useCallback(
    async (guid: string) => {
      if (switchingScheme !== null) return;
      setSwitchingScheme(guid);
      setErrorBanner(null);
      try {
        await setActivePowerScheme(guid);
        const [latest, boostRes] = await Promise.allSettled([
          listPowerSchemes(),
          getCpuBoostState(),
        ]);
        let activeName = "已激活";
        if (latest.status === "fulfilled") {
          setSchemes(latest.value);
          const active = latest.value.find((s) => s.is_active);
          if (active?.name) {
            activeName = active.name;
            onPowerSchemeChange?.(active.name);
          }
        }
        if (boostRes.status === "fulfilled") {
          setCpuBoost(boostRes.value);
        }
        flashStatus(`已切换电源计划：${activeName}`);
      } catch (err) {
        setErrorBanner(
          `切换电源计划失败：${err instanceof Error ? err.message : String(err)}`,
        );
      } finally {
        setSwitchingScheme(null);
      }
    },
    [flashStatus, onPowerSchemeChange, switchingScheme],
  );

  const handleToggleAutostart = useCallback(
    async (next: boolean) => {
      if (updatingAutostart) return;
      setUpdatingAutostart(true);
      setErrorBanner(null);
      try {
        const result = await setAutostartEnabled(next);
        setAutostart(result);
        flashStatus(result ? "已开启开机自启" : "已关闭开机自启");
      } catch (err) {
        setErrorBanner(
          `更新开机自启失败：${err instanceof Error ? err.message : String(err)}`,
        );
      } finally {
        setUpdatingAutostart(false);
      }
    },
    [flashStatus, updatingAutostart],
  );

  const handleApplyRulesNow = useCallback(async () => {
    if (applyingNow) return;
    setApplyingNow(true);
    setErrorBanner(null);
    try {
      const snap = await getLiveBattery();
      const isAc = snap.power_online;
      const appliedActions: string[] = [];

      if (config.auto_refresh_enabled) {
        const targetHz = isAc ? config.ac_refresh_hz : config.dc_refresh_hz;
        if (targetHz > 0 && displayState?.current_hz !== targetHz) {
          const updated = await setDisplayRefreshRate(targetHz);
          setDisplayState(updated);
          onRefreshRateChange?.(updated);
          appliedActions.push(`刷新率 ${updated.current_hz}Hz`);
        }
      }

      if (config.auto_scheme_enabled) {
        const targetGuid = isAc ? config.ac_scheme_guid : config.dc_scheme_guid;
        if (targetGuid) {
          await setActivePowerScheme(targetGuid);
          const [latest, boostRes] = await Promise.allSettled([
            listPowerSchemes(),
            getCpuBoostState(),
          ]);
          if (latest.status === "fulfilled") {
            setSchemes(latest.value);
            const active = latest.value.find((s) => s.is_active);
            if (active?.name) {
              onPowerSchemeChange?.(active.name);
              appliedActions.push(`电源计划 ${active.name}`);
            }
          }
          if (boostRes.status === "fulfilled") {
            setCpuBoost(boostRes.value);
          }
        }
      }

      if (appliedActions.length > 0) {
        flashStatus(
          `按当前${isAc ? "插电" : "拔电"}状态已应用：${appliedActions.join("、")}`,
        );
      } else if (!config.auto_refresh_enabled && !config.auto_scheme_enabled) {
        flashStatus("尚未开启自动刷新率或自动电源计划规则");
      } else {
        flashStatus(`当前${isAc ? "插电" : "拔电"}状态已与目标规则一致`);
      }
    } catch (err) {
      setErrorBanner(
        `立即应用失败：${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setApplyingNow(false);
    }
  }, [applyingNow, config, displayState?.current_hz, flashStatus, onRefreshRateChange]);

  const supportedRates = useMemo(() => {
    const raw = displayState?.supported_hz ?? [];
    if (raw.length > 0) return raw;
    return [60];
  }, [displayState?.supported_hz]);

  const boostModes = useMemo(() => {
    if (cpuBoost?.available_modes && cpuBoost.available_modes.length > 0) {
      return cpuBoost.available_modes;
    }
    return FALLBACK_BOOST_MODES;
  }, [cpuBoost?.available_modes]);

  const activeScheme = useMemo(
    () => schemes.find((s) => s.is_active) ?? null,
    [schemes],
  );

  const selectClass =
    "h-[30px] w-full cursor-pointer rounded-[5px] border px-2.5 text-[12.5px] transition-colors disabled:cursor-not-allowed disabled:opacity-50";

  return (
    <div className="flex min-h-full flex-col">
      {/* 顶部紧凑工具条 */}
      <div
        className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-2"
        style={{
          borderColor: "var(--border-hairline)",
          backgroundColor: "var(--bg-surface)",
        }}
      >
        <div className="flex flex-wrap items-center gap-3 text-[12.5px]">
          <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
            <Monitor className="h-3.5 w-3.5 text-[var(--accent)]" />
            {displayState ? (
              <>
                <span className="tnum">
                  {displayState.width} × {displayState.height}
                </span>
                <span className="text-[var(--text-muted)]">·</span>
                <span
                  className="tnum font-semibold"
                  style={{ color: "var(--accent)" }}
                >
                  {displayState.current_hz} Hz
                </span>
              </>
            ) : (
              <span className="text-[var(--text-muted)]">识别显示器中...</span>
            )}
          </span>

          {activeScheme && (
            <>
              <span
                className="h-3.5 w-[1px]"
                style={{ backgroundColor: "var(--border-hairline)" }}
              />
              <span className="text-[var(--text-secondary)]">
                当前方案：
                <span className="font-medium text-[var(--text-primary)]">
                  {activeScheme.name}
                </span>
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-2">
          {(savingConfig || statusMessage) && (
            <span className="tnum inline-flex items-center gap-1 text-[12px] text-[var(--text-secondary)]">
              {savingConfig ? (
                <>
                  <Loader2 className="h-3 w-3 animate-spin" />
                  保存中...
                </>
              ) : (
                <>
                  <Check
                    className="h-3.5 w-3.5"
                    style={{ color: "var(--sem-green)" }}
                  />
                  {statusMessage}
                </>
              )}
            </span>
          )}

          <button
            type="button"
            onClick={() => void handleApplyRulesNow()}
            disabled={loading || applyingNow}
            className="slumber-btn"
            title="依据当前插电/拔电状态立即执行已启用的刷新率与电源计划规则"
          >
            {applyingNow ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Play className="h-3 w-3" />
            )}
            立即应用
          </button>

          <button
            type="button"
            onClick={() => void loadAll(false)}
            disabled={loading || refreshing}
            className="slumber-btn"
          >
            <RefreshCw
              className={`h-3 w-3 ${refreshing ? "animate-spin" : ""}`}
            />
            刷新状态
          </button>
        </div>
      </div>

      {errorBanner && (
        <div
          className="shrink-0 border-b px-4 py-2 text-[12px]"
          style={{
            borderColor: "var(--border-hairline)",
            backgroundColor: "var(--sem-rose-bg)",
            color: "var(--sem-rose)",
          }}
        >
          {errorBanner}
        </div>
      )}

      {/* 无边框 2×2 精密分栏矩阵 */}
      {loading ? (
        <div className="grid flex-1 grid-cols-1 lg:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="space-y-3 border-b p-5 lg:odd:border-r"
              style={{ borderColor: "var(--border-hairline)" }}
            >
              <div
                className="h-4 w-40 animate-pulse rounded"
                style={{ backgroundColor: "var(--bg-control)" }}
              />
              <div
                className="h-8 w-full animate-pulse rounded"
                style={{ backgroundColor: "var(--bg-control)" }}
              />
              <div
                className="h-8 w-3/4 animate-pulse rounded"
                style={{ backgroundColor: "var(--bg-control)" }}
              />
            </div>
          ))}
        </div>
      ) : (
        <div className="grid flex-1 grid-cols-1 lg:grid-cols-2">
          {/* ==============================================================
           * 分区 1：屏幕刷新率自动联动
           * ============================================================ */}
          <section
            className="flex flex-col gap-3.5 border-b p-4 lg:border-r"
            style={{ borderColor: "var(--border-hairline)" }}
          >
            <div className="flex items-baseline justify-between gap-2">
              <div>
                <h2 className="section-title">屏幕刷新率自动联动</h2>
                <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                  通过原生 Win32 显示接口平滑切换，零黑框且无需管理员权限
                </p>
              </div>
              <span className="tnum shrink-0 text-[12px] font-medium text-[var(--text-secondary)]">
                当前 {displayState?.current_hz ?? "--"} Hz
              </span>
            </div>

            {/* 立即手动切换分段条 */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[12.5px]">
                <span className="font-medium text-[var(--text-secondary)]">
                  手动立即切换
                </span>
                {switchingHz !== null && (
                  <span className="tnum inline-flex items-center gap-1 text-[12px] text-[var(--accent)]">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    正在切换至 {switchingHz} Hz...
                  </span>
                )}
              </div>
              <div className="slumber-segmented flex-wrap">
                {supportedRates.map((hz) => {
                  const isCurrent = displayState?.current_hz === hz;
                  return (
                    <button
                      key={hz}
                      type="button"
                      disabled={switchingHz !== null}
                      data-active={isCurrent}
                      onClick={() => void handleManualHzChange(hz)}
                      className="slumber-segmented-item tnum"
                    >
                      {hz} Hz
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 自动切换开关 */}
            <div
              className="flex items-center justify-between gap-4 border-t pt-4"
              style={{ borderColor: "var(--border-subtle)" }}
            >
              <div className="min-w-0">
                <div className="text-[13px] font-medium text-[var(--text-primary)]">
                  插拔电源自动切换刷新率
                </div>
                <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                  拔电瞬间降刷省电，插电自动恢复高刷体验
                </div>
              </div>
              <FluentToggle
                checked={config.auto_refresh_enabled}
                onChange={(next) => {
                  const acHz =
                    config.ac_refresh_hz > 0
                      ? config.ac_refresh_hz
                      : pickRecommendedAcHz(
                          supportedRates,
                          displayState?.current_hz ?? 60,
                        );
                  const dcHz =
                    config.dc_refresh_hz > 0
                      ? config.dc_refresh_hz
                      : pickRecommendedDcHz(supportedRates);
                  void persistConfig(
                    {
                      ...config,
                      auto_refresh_enabled: next,
                      ac_refresh_hz: acHz,
                      dc_refresh_hz: dcHz,
                    },
                    next ? "已开启自动刷新率联动" : "已关闭自动刷新率联动",
                  );
                }}
                label="插拔电源自动切换刷新率"
                theme={theme}
              />
            </div>

            {/* AC / DC 目标刷新率下拉 */}
            <div
              className={`grid grid-cols-2 gap-4 transition-opacity ${
                config.auto_refresh_enabled ? "opacity-100" : "opacity-65"
              }`}
            >
              <label className="space-y-1.5">
                <span className="block text-[12px] font-medium text-[var(--text-secondary)]">
                  插电目标刷新率 (AC)
                </span>
                <select
                  value={config.ac_refresh_hz}
                  onChange={(e) =>
                    void persistConfig(
                      { ...config, ac_refresh_hz: Number(e.target.value) },
                      "已更新插电目标刷新率",
                    )
                  }
                  className={`${selectClass} tnum`}
                  style={{
                    backgroundColor: "var(--bg-control)",
                    borderColor: "var(--border-hairline)",
                    color: "var(--text-primary)",
                  }}
                >
                  {supportedRates.map((hz) => (
                    <option key={hz} value={hz}>
                      {hz} Hz
                      {hz === supportedRates[supportedRates.length - 1]
                        ? "（最高刷）"
                        : ""}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1.5">
                <span className="block text-[12px] font-medium text-[var(--text-secondary)]">
                  拔电目标刷新率 (DC)
                </span>
                <select
                  value={config.dc_refresh_hz}
                  onChange={(e) =>
                    void persistConfig(
                      { ...config, dc_refresh_hz: Number(e.target.value) },
                      "已更新拔电目标刷新率",
                    )
                  }
                  className={`${selectClass} tnum`}
                  style={{
                    backgroundColor: "var(--bg-control)",
                    borderColor: "var(--border-hairline)",
                    color: "var(--text-primary)",
                  }}
                >
                  {supportedRates.map((hz) => (
                    <option key={hz} value={hz}>
                      {hz} Hz{hz === 60 ? "（推荐省电）" : ""}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {/* 全屏跳过开关 */}
            <div
              className="flex items-center justify-between gap-4 border-t pt-3.5"
              style={{ borderColor: "var(--border-subtle)" }}
            >
              <div className="min-w-0">
                <div className="text-[13px] font-medium text-[var(--text-primary)]">
                  全屏应用或游戏时跳过自动切换
                </div>
                <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                  检测到全屏独占窗口时暂缓切刷新率，避免游戏途中闪屏
                </div>
              </div>
              <FluentToggle
                checked={config.skip_refresh_in_fullscreen}
                onChange={(next) =>
                  void persistConfig(
                    { ...config, skip_refresh_in_fullscreen: next },
                    next ? "已开启全屏防误切保护" : "已关闭全屏防误切保护",
                  )
                }
                label="全屏应用或游戏时跳过自动切换"
                theme={theme}
              />
            </div>
          </section>

          {/* ==============================================================
           * 分区 2：CPU 睿频与电源计划联动
           * ============================================================ */}
          <section
            className="flex flex-col gap-3.5 border-b p-4"
            style={{ borderColor: "var(--border-hairline)" }}
          >
            <div className="flex items-baseline justify-between gap-2">
              <div>
                <h2 className="section-title">CPU 睿频与电源计划联动</h2>
                <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                  读写标准 Windows PERFBOOSTMODE 策略，首次修改自动备份原始值
                </p>
              </div>
              {cpuBoost && (
                <span className="shrink-0 text-[12px] text-[var(--text-secondary)]">
                  DC：{cpuBoost.dc_label}
                </span>
              )}
            </div>

            {/* 未提权温和提示条 */}
            {!isElevated && (
              <div
                className="flex items-center justify-between gap-3 rounded-[4px] border px-3 py-2 text-[12px]"
                style={{
                  borderColor: "var(--border-hairline)",
                  borderLeftWidth: "3px",
                  borderLeftColor: "var(--sem-amber)",
                  backgroundColor: "var(--bg-surface)",
                }}
              >
                <span className="inline-flex items-center gap-2 text-[var(--text-secondary)]">
                  <ShieldAlert
                    className="h-3.5 w-3.5 shrink-0"
                    style={{ color: "var(--sem-amber)" }}
                  />
                  修改 CPU 睿频挡位需管理员权限；切换下方电源计划无需提权
                </span>
                <button
                  type="button"
                  onClick={() => void onRestartAdmin()}
                  className="slumber-btn shrink-0"
                >
                  提权重启
                </button>
              </div>
            )}

            {/* CPU 睿频 AC/DC 7 档下拉 */}
            <div className="grid grid-cols-2 gap-4">
              <label className="space-y-1.5">
                <span className="flex items-center justify-between text-[12px] font-medium text-[var(--text-secondary)]">
                  <span>插电 CPU 睿频 (AC)</span>
                  {updatingBoost && (
                    <Loader2 className="h-3 w-3 animate-spin text-[var(--accent)]" />
                  )}
                </span>
                <select
                  value={cpuBoost?.ac_index ?? 2}
                  disabled={updatingBoost || !cpuBoost}
                  onChange={(e) =>
                    void handleBoostChange("ac", Number(e.target.value))
                  }
                  className={selectClass}
                  style={{
                    backgroundColor: "var(--bg-control)",
                    borderColor: "var(--border-hairline)",
                    color: "var(--text-primary)",
                  }}
                >
                  {boostModes.map((opt) => (
                    <option key={opt.index} value={opt.index}>
                      {opt.index} · {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1.5">
                <span className="block text-[12px] font-medium text-[var(--text-secondary)]">
                  拔电 CPU 睿频 (DC)
                </span>
                <select
                  value={cpuBoost?.dc_index ?? 2}
                  disabled={updatingBoost || !cpuBoost}
                  onChange={(e) =>
                    void handleBoostChange("dc", Number(e.target.value))
                  }
                  className={selectClass}
                  style={{
                    backgroundColor: "var(--bg-control)",
                    borderColor: "var(--border-hairline)",
                    color: "var(--text-primary)",
                  }}
                >
                  {boostModes.map((opt) => (
                    <option key={opt.index} value={opt.index}>
                      {opt.index} · {opt.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {/* 电源计划自动联动 */}
            <div
              className="flex items-center justify-between gap-4 border-t pt-4"
              style={{ borderColor: "var(--border-subtle)" }}
            >
              <div className="min-w-0">
                <div className="text-[13px] font-medium text-[var(--text-primary)]">
                  插拔电源自动切换电源计划
                </div>
                <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                  插电与电池供电分别绑定独立 Windows 电源方案
                </div>
              </div>
              <FluentToggle
                checked={config.auto_scheme_enabled}
                onChange={(next) =>
                  void persistConfig(
                    { ...config, auto_scheme_enabled: next },
                    next ? "已开启电源计划自动切换" : "已关闭电源计划自动切换",
                  )
                }
                label="插拔电源自动切换电源计划"
                theme={theme}
              />
            </div>

            <div
              className={`grid grid-cols-2 gap-4 transition-opacity ${
                config.auto_scheme_enabled ? "opacity-100" : "opacity-65"
              }`}
            >
              <label className="space-y-1.5">
                <span className="block text-[12px] font-medium text-[var(--text-secondary)]">
                  插电目标方案 (AC)
                </span>
                <select
                  value={config.ac_scheme_guid ?? ""}
                  onChange={(e) =>
                    void persistConfig(
                      {
                        ...config,
                        ac_scheme_guid: e.target.value || null,
                      },
                      "已更新插电电源计划",
                    )
                  }
                  className={selectClass}
                  style={{
                    backgroundColor: "var(--bg-control)",
                    borderColor: "var(--border-hairline)",
                    color: "var(--text-primary)",
                  }}
                >
                  <option value="">保持不变</option>
                  {schemes.map((s) => (
                    <option key={s.guid} value={s.guid}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1.5">
                <span className="block text-[12px] font-medium text-[var(--text-secondary)]">
                  拔电目标方案 (DC)
                </span>
                <select
                  value={config.dc_scheme_guid ?? ""}
                  onChange={(e) =>
                    void persistConfig(
                      {
                        ...config,
                        dc_scheme_guid: e.target.value || null,
                      },
                      "已更新拔电电源计划",
                    )
                  }
                  className={selectClass}
                  style={{
                    backgroundColor: "var(--bg-control)",
                    borderColor: "var(--border-hairline)",
                    color: "var(--text-primary)",
                  }}
                >
                  <option value="">保持不变</option>
                  {schemes.map((s) => (
                    <option key={s.guid} value={s.guid}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {/* 立即手动切换电源计划 */}
            {schemes.length > 0 && (
              <div
                className="space-y-2 border-t pt-3.5"
                style={{ borderColor: "var(--border-subtle)" }}
              >
                <div className="text-[12px] font-medium text-[var(--text-secondary)]">
                  手动切换当前系统电源计划
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {schemes.map((s) => {
                    const isBusy = switchingScheme === s.guid;
                    return (
                      <button
                        key={s.guid}
                        type="button"
                        disabled={switchingScheme !== null || s.is_active}
                        onClick={() => void handleSwitchScheme(s.guid)}
                        className="slumber-btn"
                        style={
                          s.is_active
                            ? {
                                borderColor: "var(--accent-border)",
                                backgroundColor: "var(--accent-bg)",
                                color: "var(--accent)",
                                opacity: 1,
                                cursor: "default",
                              }
                            : undefined
                        }
                        title={s.guid}
                      >
                        {isBusy ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <span
                            className="h-1.5 w-1.5 rounded-full"
                            style={{
                              backgroundColor: s.is_active
                                ? "var(--sem-green)"
                                : "var(--text-muted)",
                            }}
                          />
                        )}
                        <span>{s.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          {/* ==============================================================
           * 分区 3：主动异常提醒
           * ============================================================ */}
          <section
            className="flex flex-col gap-3.5 border-b p-4 lg:border-r lg:border-b-0"
            style={{ borderColor: "var(--border-hairline)" }}
          >
            <div className="flex items-baseline justify-between gap-2">
              <div>
                <h2 className="section-title">主动异常提醒</h2>
                <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                  后台守护进程检测到异常能耗特征时推送 Windows 原生通知
                </p>
              </div>
              <span className="shrink-0 text-[12px] text-[var(--text-muted)]">
                桌面通知
              </span>
            </div>

            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="text-[13px] font-medium text-[var(--text-primary)]">
                  睡眠异常掉电通知
                </div>
                <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                  每次从睡眠或待机唤醒后自动核算耗电率，超出阈值立即告警
                </div>
              </div>
              <FluentToggle
                checked={config.sleep_drain_alert_enabled}
                onChange={(next) =>
                  void persistConfig(
                    { ...config, sleep_drain_alert_enabled: next },
                    next ? "已开启睡眠掉电提醒" : "已关闭睡眠掉电提醒",
                  )
                }
                label="睡眠异常掉电通知"
                theme={theme}
              />
            </div>

            <div
              className={`flex flex-wrap items-center justify-between gap-3 transition-opacity ${
                config.sleep_drain_alert_enabled ? "opacity-100" : "opacity-55"
              }`}
            >
              <span className="text-[12.5px] font-medium text-[var(--text-secondary)]">
                异常掉电触发阈值
              </span>
              <div className="slumber-segmented">
                {DRAIN_THRESHOLDS.map((val) => {
                  const active =
                    Math.abs(
                      config.sleep_drain_alert_threshold_pct_per_hr - val,
                    ) < 0.05;
                  return (
                    <button
                      key={val}
                      type="button"
                      data-active={active}
                      onClick={() =>
                        void persistConfig(
                          {
                            ...config,
                            sleep_drain_alert_threshold_pct_per_hr: val,
                          },
                          `告警阈值已设为 ${val.toFixed(1)} %/h`,
                        )
                      }
                      className="slumber-segmented-item tnum"
                    >
                      {val.toFixed(1)} %/h
                    </button>
                  );
                })}
              </div>
            </div>

            <div
              className="flex items-center justify-between gap-4 border-t pt-4"
              style={{ borderColor: "var(--border-subtle)" }}
            >
              <div className="min-w-0">
                <div className="text-[13px] font-medium text-[var(--text-primary)]">
                  充电器功率不足提醒（边充边掉电）
                </div>
                <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                  插电持续超过 30 秒且电池净放电超过 2W 时单次温和提醒
                </div>
              </div>
              <FluentToggle
                checked={config.charger_underpower_alert_enabled}
                onChange={(next) =>
                  void persistConfig(
                    { ...config, charger_underpower_alert_enabled: next },
                    next ? "已开启充电器功率不足提醒" : "已关闭充电器功率不足提醒",
                  )
                }
                label="充电器功率不足提醒"
                theme={theme}
              />
            </div>
          </section>

          {/* ==============================================================
           * 分区 4：托盘驻留与启动
           * ============================================================ */}
          <section className="flex flex-col gap-3.5 p-4">
            <div className="flex items-baseline justify-between gap-2">
              <div>
                <h2 className="section-title">托盘驻留与启动</h2>
                <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                  系统托盘实时展示电量与功率，右键菜单可随时快速切刷或常亮
                </p>
              </div>
              <span className="shrink-0 text-[12px] text-[var(--text-muted)]">
                轻常驻守护
              </span>
            </div>

            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="text-[13px] font-medium text-[var(--text-primary)]">
                  开机自动启动
                </div>
                <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                  写入当前用户启动项（HKCU\...\Run），免提权自动启用后台守护
                </div>
              </div>
              <FluentToggle
                checked={autostart}
                disabled={updatingAutostart}
                onChange={(next) => void handleToggleAutostart(next)}
                label="开机自动启动"
                theme={theme}
              />
            </div>

            <div
              className="flex items-center justify-between gap-4 border-t pt-4"
              style={{ borderColor: "var(--border-subtle)" }}
            >
              <div className="min-w-0">
                <div className="text-[13px] font-medium text-[var(--text-primary)]">
                  关闭窗口时隐藏到系统托盘
                </div>
                <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                  点击右上角关闭按钮后保持后台自动省电运行，托盘右键可彻底退出
                </div>
              </div>
              <FluentToggle
                checked={config.close_to_tray}
                onChange={(next) =>
                  void persistConfig(
                    { ...config, close_to_tray: next },
                    next ? "关闭窗口将隐藏至托盘" : "关闭窗口将直接退出应用",
                  )
                }
                label="关闭窗口时隐藏到系统托盘"
                theme={theme}
              />
            </div>

            <div
              className="flex items-center justify-between gap-4 border-t pt-4"
              style={{ borderColor: "var(--border-subtle)" }}
            >
              <div className="min-w-0">
                <div className="text-[13px] font-medium text-[var(--text-primary)]">
                  启动时静默最小化到托盘
                </div>
                <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                  程序启动时不主动弹出主窗口，静默驻留任务栏托盘区
                </div>
              </div>
              <FluentToggle
                checked={config.start_minimized}
                onChange={(next) =>
                  void persistConfig(
                    { ...config, start_minimized: next },
                    next ? "已开启静默启动到托盘" : "已关闭静默启动",
                  )
                }
                label="启动时静默最小化到托盘"
                theme={theme}
              />
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
