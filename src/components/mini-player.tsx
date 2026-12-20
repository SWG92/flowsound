import { Maximize2, Pause, Play, SkipBack, SkipForward, Loader2, Music2 } from "lucide-react";
import { usePlayerStore } from "@/lib/store";
import { setMiniMode, windowStartDragging } from "@/lib/backend";
import { coverImage, fallbackCover } from "@/lib/utils";

export function MiniPlayer() {
  const song = usePlayerStore((s) => s.currentSong);
  const playing = usePlayerStore((s) => s.isPlaying);
  const loading = usePlayerStore((s) => s.isLoading);
  const progress = usePlayerStore((s) => (s.duration > 0 ? Math.min(1, s.currentTime / s.duration) : 0));
  const lyric = usePlayerStore((s) => s.lyrics[s.currentLyricIndex]?.text);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const prevSong = usePlayerStore((s) => s.prevSong);
  const nextSong = usePlayerStore((s) => s.nextSong);
  const setMiniStore = usePlayerStore((s) => s.setMiniMode);

  const restore = async () => {
    const enabled = await setMiniMode(false);
    setMiniStore(enabled);
  };

  return (
    <section
      aria-label="迷你播放"
      className="fixed inset-0 z-[999] flex items-center gap-3 px-3.5 bg-[#0e0f15] text-white select-none overflow-hidden"
      onMouseDown={(e) => {
        if ((e.target as HTMLElement).closest("button")) return;
        if (e.buttons === 1) void windowStartDragging();
      }}
    >
      {/* 柔和封面氛围光影 */}
      {song?.album?.picUrl && (
        <img
          src={song.platform === "local" ? song.album.picUrl : coverImage(song, 128)}
          onError={fallbackCover}
          alt=""
          aria-hidden="true"
          className="pointer-events-none absolute -inset-6 w-[calc(100%+48px)] h-[calc(100%+48px)] object-cover blur-2xl saturate-150 opacity-30"
        />
      )}
      <div className="pointer-events-none absolute inset-0 bg-[#0d0e14]/65 backdrop-blur-md" />

      <div className="relative z-10 size-12 rounded-lg overflow-hidden bg-white/5 shrink-0 shadow-md ring-1 ring-white/10">
        {song?.album?.picUrl ? (
          <img
            src={song.platform === "local" ? song.album.picUrl : coverImage(song, 128)}
            onError={fallbackCover}
            draggable={false}
            alt=""
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="w-full h-full grid place-items-center text-white/40">
            <Music2 className="size-5" />
          </div>
        )}
      </div>

      <div className="relative z-10 min-w-0 flex-1">
        <p className="truncate text-[13px] font-semibold">{song?.name || "FlowSound"}</p>
        <p className="truncate text-[11px] text-white/65 mt-0.5">
          {lyric || song?.artists.map((a) => a.name).join(" / ") || "请先选择歌曲"}
        </p>
      </div>

      <div className="relative z-10 flex items-center gap-1 shrink-0">
        <button
          type="button"
          disabled={!song}
          title="上一首"
          onClick={prevSong}
          className="size-7 rounded-full grid place-items-center text-white/80 hover:text-white hover:bg-white/10 disabled:opacity-30 cursor-pointer"
        >
          <SkipBack className="size-3.5 fill-current" />
        </button>
        <button
          type="button"
          disabled={!song && !loading}
          title={playing ? "暂停" : "播放"}
          onClick={togglePlay}
          className="size-8 rounded-full grid place-items-center bg-white text-[#111116] hover:opacity-90 disabled:opacity-30 cursor-pointer"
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
          className="size-7 rounded-full grid place-items-center text-white/80 hover:text-white hover:bg-white/10 disabled:opacity-30 cursor-pointer"
        >
          <SkipForward className="size-3.5 fill-current" />
        </button>
        <button
          type="button"
          title="恢复主窗口"
          onClick={() => void restore()}
          className="size-7 rounded-full grid place-items-center text-white/60 hover:text-white hover:bg-white/10 cursor-pointer ml-0.5"
        >
          <Maximize2 className="size-3.5" />
        </button>
      </div>

      <div className="absolute inset-x-0 bottom-0 h-[2px] bg-white/10">
        <div
          className="h-full origin-left bg-[var(--accent)] transition-transform duration-200"
          style={{ transform: `scaleX(${progress})` }}
        />
      </div>
    </section>
  );
}
