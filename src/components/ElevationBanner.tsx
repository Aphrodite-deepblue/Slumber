import { useState } from "react";
import { ShieldAlert, ShieldCheck, Loader2 } from "lucide-react";
import { restartAsAdmin } from "../services/api";

export interface ElevationBannerProps {
  title?: string;
  description: string;
  onRestart?: () => void;
}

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
    <div className="slumber-card relative overflow-hidden border-amber-500/30 bg-amber-500/[0.06] p-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-500/30 bg-amber-500/15 text-amber-500">
            <ShieldAlert className="h-5 w-5" />
          </div>
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              {title}
            </h3>
            <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
              {description}
            </p>
            {error && (
              <p className="pt-1 text-xs text-rose-500">
                提权启动失败：{error}
              </p>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={handleRestart}
          disabled={launching}
          className="inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-xs font-semibold text-zinc-950 shadow-sm transition hover:bg-amber-400 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {launching ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <ShieldCheck className="h-4 w-4" />
          )}
          {launching ? "正在请求 UAC 提权..." : "以管理员身份重启 Slumber"}
        </button>
      </div>
    </div>
  );
}
