import { useState, type PointerEvent } from "react";
import {
  Heart,
  Loader2,
  Maximize2,
  Music2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
} from "lucide-react";
import { usePlayerStore } from "@/lib/store";
import { audioPlayer } from "@/lib/audio-player";
import { songKey } from "@/lib/song-list";
import { setMiniMode, windowStartDragging } from "@/lib/backend";
import { coverImage, fallbackCover } from "@/lib/utils";

export function MiniPlayer() {
  const song = usePlayerStore((s) => s.currentSong);
  const playing = usePlayerStore((s) => s.isPlaying);
  const loading = usePlayerStore((s) => s.isLoading);
  const currentTime = usePlayerStore((s) => s.currentTime);
  const duration = usePlayerStore((s) => s.duration);
  const lyric = usePlayerStore((s) => s.lyrics[s.currentLyricIndex]?.text);
  const fav = usePlayerStore((s) =>
    s.currentSong ? s.favoriteKeys.includes(songKey(s.currentSong)) : false
  );
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const toggleFavorite = usePlayerStore((s) => s.toggleFavorite);
  const prevSong = usePlayerStore((s) => s.prevSong);
  const nextSong = usePlayerStore((s) => s.nextSong);
  const setMiniStore = usePlayerStore((s) => s.setMiniMode);

  const [scrubRatio, setScrubRatio] = useState<number | null>(null);
  const progress =
    scrubRatio !== null
      ? scrubRatio
      : duration > 0
        ? Math.min(1, Math.max(0, currentTime / duration))
        : 0;

  const restore = async () => {
    const enabled = await setMiniMode(false);
    setMiniStore(enabled);
  };

  const ratioFromPointer = (e: PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
  };

  return (
    <section
      aria-label="迷你播放"
      className="fixed inset-0 z-[999] flex items-center gap-3 px-3.5 bg-[#0c0d14] text-white select-none overflow-hidden"
      onMouseDown={(e) => {
        if ((e.target as HTMLElement).closest("button, input, [role='slider']")) return;
        if (e.buttons === 1) void windowStartDragging();
      }}
    >
      {/* 柔和封面氛围光影 */}
      {song?.album?.picUrl && (
        <img
          src={song.platform === "local" ? song.album.picUrl : coverImage(song, 160)}
          onError={fallbackCover}
          alt=""
          aria-hidden="true"
          decoding="async"
          referrerPolicy="no-referrer"
          className="pointer-events-none absolute -inset-6 w-[calc(100%+48px)] h-[calc(100%+48px)] object-cover blur-2xl saturate-150 opacity-34"
        />
      )}
      <div className="pointer-events-none absolute inset-0 bg-[#0b0c12]/62 backdrop-blur-md" />

      <div className="relative z-10 size-12 rounded-xl overflow-hidden bg-white/5 shrink-0 shadow-md ring-1 ring-white/12">
        {song?.album?.picUrl ? (
          <img
            src={song.platform === "local" ? song.album.picUrl : coverImage(song, 160)}
            onError={fallbackCover}
            draggable={false}
            alt=""
            decoding="async"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="w-full h-full grid place-items-center text-white/40">
            <Music2 className="size-5" />
          </div>
        )}
      </div>

      <div className="relative z-10 min-w-0 flex-1">
        <p className="truncate text-[13px] font-semibold tracking-tight">{song?.name || "FlowSound"}</p>
        <p className="truncate text-[11px] text-white/62 mt-0.5">
          {lyric || song?.artists.map((a) => a.name).join(" / ") || "请先选择歌曲"}
        </p>
      </div>

      <div className="relative z-10 flex items-center gap-0.5 shrink-0">
        <button
          type="button"
          disabled={!song}
          title={fav ? "取消收藏" : "收藏"}
          aria-label={fav ? "取消收藏" : "收藏"}
          onClick={() => song && toggleFavorite(song)}
          className={`size-7 rounded-full grid place-items-center hover:bg-white/10 disabled:opacity-30 cursor-pointer transition-colors ${
            fav ? "text-rose-400" : "text-white/58 hover:text-white"
          }`}
        >
          <Heart className={`size-3.5 ${fav ? "fill-current" : ""}`} />
        </button>
        <button
          type="button"
          disabled={!song}
          title="上一首"
          onClick={prevSong}
          className="size-7 rounded-full grid place-items-center text-white/78 hover:text-white hover:bg-white/10 disabled:opacity-30 cursor-pointer transition-colors"
        >
          <SkipBack className="size-3.5 fill-current" />
        </button>
        <button
          type="button"
          disabled={!song && !loading}
          title={playing ? "暂停" : "播放"}
          onClick={togglePlay}
          className="size-8 rounded-full grid place-items-center bg-white/18 text-white ring-1 ring-white/22 hover:bg-white/26 disabled:opacity-30 cursor-pointer transition-all active:scale-95 backdrop-blur-sm"
        >
          {loading ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : playing ? (
            <Pause className="size-3.5 fill-current" />
          ) : (
            <Play className="size-3.5 fill-current ml-0.5" />
          )}
        </button>
        <button
          type="button"
          disabled={!song}
          title="下一首"
          onClick={() => nextSong(false)}
          className="size-7 rounded-full grid place-items-center text-white/78 hover:text-white hover:bg-white/10 disabled:opacity-30 cursor-pointer transition-colors"
        >
          <SkipForward className="size-3.5 fill-current" />
        </button>
        <button
          type="button"
          title="恢复主窗口"
          onClick={() => void restore()}
          className="size-7 rounded-full grid place-items-center text-white/56 hover:text-white hover:bg-white/10 cursor-pointer ml-0.5 transition-colors"
        >
          <Maximize2 className="size-3.5" />
        </button>
      </div>

      {/* 可拖动/点击定位的底部细线进度条 */}
      <div
        role="slider"
        aria-label="迷你播放进度"
        aria-valuemin={0}
        aria-valuemax={Math.round(duration || 0)}
        aria-valuenow={Math.round(progress * (duration || 0))}
        tabIndex={song ? 0 : -1}
        onPointerDown={(e) => {
          if (!song || duration <= 0) return;
          e.currentTarget.setPointerCapture?.(e.pointerId);
          setScrubRatio(ratioFromPointer(e));
        }}
        onPointerMove={(e) => {
          if (scrubRatio === null) return;
          setScrubRatio(ratioFromPointer(e));
        }}
        onPointerUp={(e) => {
          if (scrubRatio === null) return;
          const next = ratioFromPointer(e);
          setScrubRatio(null);
          audioPlayer.seek(next * duration);
        }}
        onPointerCancel={() => setScrubRatio(null)}
        className="group/prog absolute inset-x-0 bottom-0 h-2 flex items-end cursor-pointer"
      >
        <div className="w-full h-[2px] group-hover/prog:h-[4px] bg-white/14 transition-[height] duration-150">
          <div
            className="h-full origin-left bg-[var(--accent)] transition-transform duration-150"
            style={{ transform: `scaleX(${progress})` }}
          />
        </div>
      </div>
    </section>
  );
}
