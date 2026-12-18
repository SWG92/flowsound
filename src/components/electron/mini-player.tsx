"use client";

import { Maximize2, Pause, Play, SkipBack, SkipForward, X } from "lucide-react";
import { usePlayerStore } from "@/lib/store";
import { coverImage, fallbackCover } from "@/lib/utils";

export function MiniPlayer({ restore }: { restore: () => void }) {
  const song = usePlayerStore(s => s.currentSong);
  const playing = usePlayerStore(s => s.isPlaying);
  const loading = usePlayerStore(s => s.isLoading);
  const progress = usePlayerStore(s => s.duration ? s.currentTime / s.duration : 0);
  const lyric = usePlayerStore(s => s.lyrics[s.currentLyricIndex]?.text);
  const state = usePlayerStore.getState;
  return (
    <section aria-label="迷你播放" className="fixed inset-0 z-[9999] flex items-center gap-3 px-4 text-white bg-gradient-to-br from-[#263943] to-[#131822]">
      <div className="app-drag min-w-0 flex flex-1 gap-3 items-center h-full">
        {song && <img alt="" draggable={false} src={coverImage(song, 128)} onError={fallbackCover} className="size-14 rounded-xl object-cover shadow-lg" />}
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{song?.name || "FlowSound"}</p>
          <p className="truncate text-xs text-white/65 mt-1">{lyric || song?.artists.map(a => a.name).join(" / ") || "请先选择歌曲"}</p>
        </div>
      </div>
      <div className="app-no-drag flex items-center gap-1 [&_button]:cursor-pointer [&_button]:grid [&_button]:place-items-center [&_button]:rounded-full [&_button:hover]:opacity-80">
        <button disabled={!song} title="上一首" className="size-7" onClick={() => state().prevSong()}><SkipBack size={16} /></button>
        <button disabled={!song} title={loading ? "取消加载" : playing ? "暂停" : "播放"} className="size-9 bg-white text-slate-900" onClick={() => state().togglePlay()}>
          {loading ? <X size={16} /> : playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
        </button>
        <button disabled={!song} title="下一首" className="size-7" onClick={() => state().nextSong()}><SkipForward size={16} /></button>
        <button title="恢复主窗口" className="size-7 text-white/70" onClick={restore}><Maximize2 size={15} /></button>
      </div>
      <div className="absolute inset-x-0 bottom-0 h-[3px] bg-white/10">
        <div className="h-full origin-left bg-teal-200" style={{ transform: "scaleX(" + Math.min(1, progress) + ")" }} />
      </div>
    </section>
  );
}
