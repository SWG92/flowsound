"use client";

import { useEffect, useRef, useState } from "react";
import { Slider } from "@/components/ui/slider";
import { usePlayerStore } from "@/lib/store";
import { audioPlayer } from "@/lib/audio-player";
import { cn } from "@/lib/utils";

function formatTime(seconds: number): string {
  if (!seconds || isNaN(seconds)) return "0:00";
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

// 两个进度条共用拖动状态管理。切歌、折叠全屏或手势取消时必须释放音频时钟。
function Timeline({ full = false, className }: { full?: boolean; className?: string }) {
  const currentTime = usePlayerStore((s) => s.currentTime);
  const duration = usePlayerStore((s) => s.duration);
  const song = usePlayerStore((s) => s.currentSong);
  const [drag, setDrag] = useState<{ song: typeof song; time: number } | null>(null);
  const pending = useRef<typeof drag>(null);
  const time = drag && drag.song === song ? drag.time : currentTime;

  useEffect(() => () => {
    if (pending.current) {
      pending.current = null;
      audioPlayer.setSeeking(false);
    }
  }, [song]);

  function finish(commit: boolean) {
    const seek = pending.current;
    if (seek && commit && seek.song === usePlayerStore.getState().currentSong) audioPlayer.seek(seek.time);
    if (seek) audioPlayer.setSeeking(false);
    pending.current = null;
    setDrag(null);
  }

  return (
    <div className={cn("flex items-center tabular-nums text-xs", full
      ? "gap-3 text-white/60 w-full" : "relative gap-2 w-full group/bar text-muted-foreground", className)}
      onPointerCancel={() => finish(false)}>
      <span className={full ? undefined : "hidden sm:inline w-10 text-right"}>{formatTime(time)}</span>
      <Slider
        aria-label="播放进度"
        value={[time]}
        max={duration || 100}
        step={0.1}
        className={cn("flex-1", full ? "player-slider-light" : "group/bar")}
        onValueChange={(val) => {
          audioPlayer.setSeeking(true);
          pending.current = { song, time: Array.isArray(val) ? val[0] : val };
          setDrag(pending.current);
        }}
        onValueCommitted={() => finish(true)}
      />
      <span className={full ? undefined : "hidden sm:inline w-10"}>{formatTime(duration)}</span>
      {!full && (
        <span className="pointer-events-none absolute -top-7 left-1/2 -translate-x-1/2 opacity-0 group-hover/bar:opacity-100 transition-opacity rounded-md bg-foreground/85 px-2 py-0.5 text-[11px] text-background whitespace-nowrap">
          {formatTime(time)} / {formatTime(duration)}
        </span>
      )}
    </div>
  );
}

export function ProgressBar() {
  return <Timeline />;
}

export function ProgressFill({ className }: { className?: string }) {
  return <Timeline full className={className} />;
}
