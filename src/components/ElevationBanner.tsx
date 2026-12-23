import { useState } from "react";
import { ShieldAlert, Loader2 } from "lucide-react";
import { restartAsAdmin } from "../services/api";

export interface ElevationBannerProps {
  title?: string;
  description: string;
  onRestart?: () => void;
}

/**
 * WinUI 3 InfoBar 风格内联提权提示条（紧凑、克制、零厚重卡片感）
 */
export default function ElevationBanner({
  title = "需要管理员权限以解锁完整诊断",
  description,
  onRestart,
}: ElevationBannerProps) {
  const [launching, setLaunching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleRestart = async () => {
    setError(null);
    setLaunching(true);
    try {
      if (onRestart) {
        await Promise.resolve(onRestart());
      } else {
        await restartAsAdmin();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLaunching(false);
    }
  };

  return (
    <div
      className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border px-3.5 py-2.5"
      style={{
        backgroundColor: "var(--bg-surface)",
        borderColor: "var(--border-hairline)",
        borderLeftWidth: "3px",
        borderLeftColor: "var(--sem-amber)",
      }}
    >
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        <ShieldAlert
          className="mt-0.5 h-4 w-4 shrink-0"
          style={{ color: "var(--sem-amber)" }}
        />
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
            <span className="text-[13px] font-semibold text-[var(--text-primary)]">
              {title}
            </span>
            <span className="text-[12.5px] text-[var(--text-secondary)]">
              {description}
            </span>
          </div>
          {error && (
            <div
              className="mt-1 text-[12px]"
              style={{ color: "var(--sem-rose)" }}
            >
              {error}
            </div>
          )}
        </div>
      </div>

      <button
        type="button"
        onClick={handleRestart}
        disabled={launching}
        className="slumber-btn slumber-btn-accent shrink-0"
      >
        {launching && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
        {launching ? "正在请求 UAC..." : "以管理员重启"}
      </button>
    </div>
  );
}
