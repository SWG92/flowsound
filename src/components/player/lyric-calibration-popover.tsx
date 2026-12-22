import { RotateCcw, Clock, Sparkles, AlertCircle } from "lucide-react";
import { usePlayerStore } from "@/lib/store";
import { formatLyricOffset } from "@/lib/lyric-time";

interface LyricCalibrationPopoverProps {
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  hasWordByWord: boolean;
  durationDiffSec: number;
}

/**
 * 全屏顶栏单曲记忆歌词时间微调器：
 * - 正偏移 = 歌词提前出现（追赶慢拍歌词）；
 * - 负偏移 = 歌词延后出现（等待带前奏 MV 或蓝牙耳机延迟）；
 * - 按 songKey 自动记忆，切回该曲自动生效。
 */
export function LyricCalibrationControl({
  open,
  onToggle,
  onClose,
  hasWordByWord,
  durationDiffSec,
}: LyricCalibrationPopoverProps) {
  const lyricOffset = usePlayerStore((s) => s.lyricOffset);
  const adjust = usePlayerStore((s) => s.adjustLyricOffset);
  const reset = usePlayerStore((s) => s.resetLyricOffset);

  const hasOffset = Math.abs(lyricOffset) >= 0.01;
  const hasDurationDrift = durationDiffSec >= 4.5 && !hasOffset;

  return (
    <div className="relative">
      <button
        type="button"
        onClick={onToggle}
        title="校准歌词时间偏移 ([ / ])"
        aria-label="校准歌词时间偏移"
        aria-expanded={open}
        className={`h-8.5 rounded-full inline-flex items-center justify-center gap-1.5 cursor-pointer transition-all duration-200 active:scale-95 ${
          hasOffset
            ? "px-3 bg-white/22 text-white ring-1 ring-white/24 text-xs font-semibold tabular-nums"
            : open
              ? "px-2.5 bg-white/18 text-white ring-1 ring-white/14 text-xs"
              : "px-2.5 text-white/65 hover:text-white hover:bg-white/12 text-xs"
        }`}
      >
        <Clock className="size-3.5 shrink-0" />
        <span className="tabular-nums">{hasOffset ? formatLyricOffset(lyricOffset) : "校准"}</span>
        {hasDurationDrift && (
          <span
            aria-hidden="true"
            className="size-1.5 rounded-full bg-amber-300 shadow-[0_0_8px_rgba(252,211,77,0.85)]"
          />
        )}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={onClose} />
          <div
            role="dialog"
            aria-label="歌词时间校准"
            onClick={(e) => e.stopPropagation()}
            className="absolute right-0 top-full mt-2.5 w-68 rounded-2xl border border-white/15 bg-[#131520]/94 backdrop-blur-2xl shadow-[0_24px_64px_rgba(0,0,0,0.68)] p-3.5 z-40 text-xs text-white space-y-3"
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
              <span className="font-mono text-xs font-semibold tabular-nums text-white/90">
                {formatLyricOffset(lyricOffset)}
              </span>
            </div>

            {durationDiffSec >= 4.5 && (
              <div className="flex items-start gap-2 px-2.5 py-2 rounded-xl bg-amber-400/12 border border-amber-300/20 text-[11px] text-amber-100/90 leading-relaxed">
                <AlertCircle className="size-3.5 shrink-0 mt-0.5 text-amber-300" />
                <span>
                  当前音源与原曲时长相差约 {Math.round(durationDiffSec)}s（可能含片头或现场前奏），可按需延后或提前微调。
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

            <div className="flex items-center justify-between text-[11px] text-white/48 pt-0.5">
              <span>负值延后 · 正值提前（单曲自动记忆）</span>
              <span className="font-mono">[ / ]</span>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
