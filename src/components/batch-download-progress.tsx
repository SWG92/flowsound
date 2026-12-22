import { Loader2 } from "lucide-react";
import { usePlayerStore } from "@/lib/store";

/** 批量下载进度浮标：仅在批量任务进行中显示，点击可直达「本地与下载」页 */
export function BatchDownloadProgress() {
  const progress = usePlayerStore((s) => s.batchDownload);
  const navigate = usePlayerStore((s) => s.navigate);
  if (!progress) return null;
  const finished = progress.done + progress.failed;
  const pct = progress.total ? Math.round((finished / progress.total) * 100) : 0;

  return (
    <button
      type="button"
      role="status"
      aria-live="polite"
      aria-label="批量下载进度"
      onClick={() => navigate("local")}
      className="fixed right-4 bottom-[96px] z-[80] w-60 text-left rounded-2xl border border-[var(--border-strong)] bg-[var(--modal-bg)] backdrop-blur-xl shadow-[var(--shadow-elevated)] px-3.5 py-3 text-xs text-[var(--text-primary)] hover:border-[var(--accent)]/50 cursor-pointer transition-colors"
    >
      <div className="flex items-center gap-2">
        <Loader2 className="size-3.5 animate-spin text-[var(--accent)] shrink-0" />
        <span className="font-semibold">批量下载中</span>
        <span className="ml-auto tabular-nums text-[var(--text-secondary)]">
          {finished} / {progress.total}
        </span>
      </div>
      <div className="mt-2 h-1.5 rounded-full bg-[var(--bg-hover)] overflow-hidden">
        <div
          className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-300 ease-[var(--ease-smooth)]"
          style={{ width: `${pct}%` }}
        />
      </div>
      {progress.failed > 0 && (
        <p className="mt-1.5 text-[11px] text-rose-400 tabular-nums">失败 {progress.failed} 首</p>
      )}
    </button>
  );
}
