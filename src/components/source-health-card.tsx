import { useCallback, useEffect, useState } from "react";
import { Activity, RefreshCw, RotateCcw } from "lucide-react";
import { getSourceHealth, isTauri, resetSourceHealth } from "@/lib/backend";
import { PLATFORMS } from "@/lib/platforms/types";
import type { PlatformHealthSnapshot } from "@/lib/types";

function pct(ok: number, fail: number): string {
  const total = ok + fail;
  if (!total) return "—";
  return `${Math.round((ok / total) * 100)}%`;
}

function scoreColor(score: number, open: boolean): string {
  if (open) return "bg-rose-500";
  if (score >= 80) return "bg-emerald-500";
  if (score >= 55) return "bg-amber-500";
  return "bg-rose-400";
}

export function SourceHealthCard() {
  const [items, setItems] = useState<PlatformHealthSnapshot[]>([]);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    if (!isTauri()) return;
    setLoading(true);
    try {
      setItems(await getSourceHealth());
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  if (!isTauri()) return null;

  const handleReset = async () => {
    setLoading(true);
    try {
      setItems(await resetSourceHealth());
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)] flex items-center gap-2">
            <Activity className="size-3.5 text-[var(--accent)]" />音源健康诊断与智能熔断
          </h2>
          <p className="text-xs text-[var(--text-secondary)] mt-1">
            基于解析成功率、真实起播成功率与响应延迟动态排序；连续失败 4 次自动软熔断 45 秒
          </p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={loading}
            onClick={() => void refresh()}
            className="inline-flex items-center gap-1 h-7.5 px-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs hover:bg-[var(--bg-hover)] disabled:opacity-45 cursor-pointer"
          >
            <RefreshCw className={`size-3 ${loading ? "animate-spin" : ""}`} />刷新
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void handleReset()}
            className="inline-flex items-center gap-1 h-7.5 px-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs hover:bg-[var(--bg-hover)] disabled:opacity-45 cursor-pointer"
          >
            <RotateCcw className="size-3" />重置
          </button>
        </div>
      </div>

      <div className="space-y-2.5">
        {items.map((item) => {
          const meta = PLATFORMS[item.platform];
          const label = meta?.name ?? item.platform;
          return (
            <div
              key={item.platform}
              className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] px-3.5 py-2.5 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-medium truncate">{label}</span>
                  {item.circuitOpen && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-rose-500/15 text-rose-400 font-medium shrink-0">
                      熔断 {item.circuitRemainingSecs}s
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-3 text-[11px] text-[var(--text-secondary)] tabular-nums shrink-0">
                  <span>解析 {pct(item.resolveOk, item.resolveFail)}</span>
                  <span>起播 {pct(item.playOk, item.playFail)}</span>
                  <span>{item.avgLatencyMs > 0 ? `${item.avgLatencyMs}ms` : "—"}</span>
                  <span className="font-semibold text-[var(--text-primary)] w-7 text-right">
                    {item.score}
                  </span>
                </div>
              </div>
              <div className="h-1.5 w-full rounded-full bg-[var(--bg-active)] overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${scoreColor(item.score, item.circuitOpen)}`}
                  style={{ width: `${Math.max(4, Math.min(100, item.score))}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
