import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Moon, BatteryCharging, ShieldAlert, Activity } from "lucide-react";

interface AppBootstrapInfo {
  app_name: string;
  version: string;
  sleep_mode: string;
  is_elevated: boolean;
}

export default function App() {
  const [info, setInfo] = useState<AppBootstrapInfo | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    invoke<AppBootstrapInfo>("get_bootstrap_info")
      .then(setInfo)
      .catch((err) => setError(String(err)));
  }, []);

  return (
    <div className="flex h-full w-full bg-zinc-950 text-zinc-100">
      <aside className="flex w-60 flex-col border-r border-zinc-800/80 bg-zinc-900/50 p-4">
        <div className="mb-8 flex items-center gap-2.5 px-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-500/20 text-indigo-400">
            <Moon className="h-4 w-4" />
          </div>
          <div>
            <div className="text-sm font-semibold tracking-tight">Slumber</div>
            <div className="text-[11px] text-zinc-400">电源与睡眠诊断</div>
          </div>
        </div>

        <nav className="space-y-1 text-sm">
          <div className="flex items-center gap-2.5 rounded-lg bg-indigo-500/15 px-3 py-2 font-medium text-indigo-300">
            <Activity className="h-4 w-4" />
            总览仪表盘
          </div>
          <div className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-zinc-400">
            <Moon className="h-4 w-4" />
            睡眠与唤醒诊断
          </div>
          <div className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-zinc-400">
            <ShieldAlert className="h-4 w-4" />
            防息屏雷达
          </div>
          <div className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-zinc-400">
            <BatteryCharging className="h-4 w-4" />
            电池健康趋势
          </div>
        </nav>

        <div className="mt-auto rounded-lg border border-zinc-800 bg-zinc-900/70 p-3 text-xs text-zinc-400">
          {info ? (
            <div className="space-y-1">
              <div className="font-medium text-zinc-200">
                v{info.version} · {info.sleep_mode}
              </div>
              <div>{info.is_elevated ? "管理员权限运行" : "标准权限运行"}</div>
            </div>
          ) : (
            <div>正在连接 Rust 后端...</div>
          )}
        </div>
      </aside>

      <main className="flex flex-1 flex-col items-center justify-center p-8">
        <div className="max-w-lg rounded-2xl border border-zinc-800 bg-zinc-900/60 p-6 text-center">
          <h1 className="text-xl font-semibold text-zinc-100">Slumber 骨架已就绪</h1>
          <p className="mt-2 text-sm text-zinc-400">
            Tauri 2 + Rust + React + Tailwind CSS 前置环境验证通过后，即可正式开发四大核心诊断模块。
          </p>
          {error && (
            <div className="mt-4 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
              {error}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
