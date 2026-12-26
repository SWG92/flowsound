import { RotateCcw, Sparkles, AlertCircle, X } from "lucide-react";
import { usePlayerStore } from "@/lib/store";
import { formatLyricOffset } from "@/lib/lyric-time";

interface LyricCalibrationDialogProps {
  open: boolean;
  onClose: () => void;
  hasWordByWord: boolean;
  durationDiffSec: number;
}

/**
 * 单曲记忆歌词时间微调浮层（按需由「更多操作」或已偏移微标唤起，不常驻占据顶栏）：
 * - 正偏移 = 歌词提前出现；负偏移 = 歌词延后出现；
 * - 按 songKey 自动记忆，支持 `[` / `]` / `\` 盲操快捷键。
 */
export function LyricCalibrationDialog({
  open,
  onClose,
  hasWordByWord,
  durationDiffSec,
}: LyricCalibrationDialogProps) {
  const lyricOffset = usePlayerStore((s) => s.lyricOffset);
  const adjust = usePlayerStore((s) => s.adjustLyricOffset);
  const reset = usePlayerStore((s) => s.resetLyricOffset);

  if (!open) return null;

  const hasOffset = Math.abs(lyricOffset) >= 0.01;

  return (
    <>
      <div className="fixed inset-0 z-30" onClick={onClose} />
      <div
        role="dialog"
        aria-label="歌词时间校准"
        onClick={(e) => e.stopPropagation()}
        className="fixed left-6 lg:left-14 bottom-8 w-72 rounded-2xl border border-white/14 bg-[#11131d]/92 backdrop-blur-2xl shadow-[0_28px_72px_rgba(0,0,0,0.72)] p-3.5 z-40 text-xs text-white space-y-3"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <span className="font-semibold text-[13px]">歌词时间校准</span>
            <span
              className={`inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-full border ${
                hasWordByWord
                  ? "bg-emerald-400/15 border-emerald-300/25 text-emerald-200"
                  : "bg-white/10 border-white/12 text-white/70"
              }`}
            >
              {hasWordByWord && <Sparkles className="size-2.5" />}
              {hasWordByWord ? "逐字毫秒" : "逐行同步"}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="font-mono text-xs font-semibold tabular-nums text-white/90">
              {formatLyricOffset(lyricOffset)}
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭校准面板"
              className="size-6 rounded-full grid place-items-center text-white/50 hover:text-white hover:bg-white/10 cursor-pointer transition-colors"
            >
              <X className="size-3.5" />
            </button>
          </div>
        </div>

        {durationDiffSec >= 4.5 && (
          <div className="flex items-start gap-2 px-2.5 py-2 rounded-xl bg-amber-400/12 border border-amber-300/20 text-[11px] text-amber-100/90 leading-relaxed">
            <AlertCircle className="size-3.5 shrink-0 mt-0.5 text-amber-300" />
            <span>
              当前音源与原曲时长相差约 {Math.round(durationDiffSec)}s，可按需延后或提前微调。
            </span>
          </div>
        )}

        <div className="grid grid-cols-5 gap-1.5">
          <button
            type="button"
            onClick={() => adjust(-0.5)}
            className="h-8.5 rounded-xl bg-white/8 hover:bg-white/16 border border-white/10 font-medium tabular-nums cursor-pointer transition-colors"
            title="歌词延后 0.5 秒"
          >
            -0.5s
          </button>
          <button
            type="button"
            onClick={() => adjust(-0.1)}
            className="h-8.5 rounded-xl bg-white/8 hover:bg-white/16 border border-white/10 font-medium tabular-nums cursor-pointer transition-colors"
            title="歌词延后 0.1 秒"
          >
            -0.1s
          </button>
          <button
            type="button"
            disabled={!hasOffset}
            onClick={reset}
            aria-label="重置歌词偏移"
            className="h-8.5 rounded-xl bg-white/10 hover:bg-white/18 border border-white/12 inline-flex items-center justify-center gap-1 font-medium disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer transition-colors"
            title="归零重置"
          >
            <RotateCcw className="size-3" />
            归零
          </button>
          <button
            type="button"
            onClick={() => adjust(0.1)}
            className="h-8.5 rounded-xl bg-white/8 hover:bg-white/16 border border-white/10 font-medium tabular-nums cursor-pointer transition-colors"
            title="歌词提前 0.1 秒"
          >
            +0.1s
          </button>
          <button
            type="button"
            onClick={() => adjust(0.5)}
            className="h-8.5 rounded-xl bg-white/8 hover:bg-white/16 border border-white/10 font-medium tabular-nums cursor-pointer transition-colors"
            title="歌词提前 0.5 秒"
          >
            +0.5s
          </button>
        </div>

        <div className="flex items-center justify-between text-[11px] text-white/45 pt-0.5">
          <span>负值延后 · 正值提前（单曲自动记忆）</span>
          <span className="font-mono">[ / ]</span>
        </div>
      </div>
    </>
  );
}
