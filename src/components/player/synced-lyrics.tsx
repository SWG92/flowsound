"use client";

import { memo, useEffect, useRef, useState } from "react";
import { LocateFixed } from "lucide-react";
import { usePlayerStore } from "@/lib/store";
import { audioPlayer } from "@/lib/audio-player";
import type { LyricLine } from "@/lib/types";

const Line = memo(function Line({ line, active, translated }: {
  line: LyricLine; active: boolean; translated: boolean;
}) {
  return (
    <button type="button" className="lyric-line" aria-current={active ? "true" : undefined}
      onClick={() => audioPlayer.seek(line.time)}>
      {line.text}
      {translated && line.transText && <span>{line.transText}</span>}
    </button>
  );
});

export function SyncedLyrics() {
  const lyrics = usePlayerStore((s) => s.lyrics);
  const loading = usePlayerStore((s) => s.lyricsLoading);
  const index = usePlayerStore((s) => s.currentLyricIndex);
  const translated = usePlayerStore((s) => s.lyricTrans);
  const viewport = useRef<HTMLDivElement>(null);
  const previous = useRef(-1);
  const [browsing, setBrowsing] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  function browse() {
    setBrowsing(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setBrowsing(false), 6000);
  }
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    const box = viewport.current;
    if (!box || browsing) return;
    const center = (animate: boolean) => {
      const line = box.querySelector<HTMLElement>('[aria-current="true"]');
      const top = line ? line.offsetTop + (line.offsetHeight - box.clientHeight) / 2 : 0;
      const smooth = animate && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      box.scrollTo({ top, behavior: smooth ? "smooth" : "instant" });
    };
    center(previous.current >= 0 && Math.abs(index - previous.current) < 4);
    previous.current = index;
  }, [index, lyrics, translated, browsing]);

  useEffect(() => {
    const box = viewport.current;
    if (!box || browsing) return;
    const observer = new ResizeObserver(() => {
      const line = box.querySelector<HTMLElement>('[aria-current="true"]');
      if (line) box.scrollTop = line.offsetTop + (line.offsetHeight - box.clientHeight) / 2;
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, [browsing, lyrics]);

  if (!lyrics.length) return <p className="text-white/70 text-center" role="status">{loading ? "正在加载歌词…" : "暂无歌词"}</p>;
  return (
    <div className="relative w-full min-h-0 h-full">
      <div ref={viewport} className="lyric-scroll scrollbar-hide" aria-label="同步歌词" role="region"
        onWheel={browse} onTouchMove={browse}
        onKeyDown={(e) => { if (["PageDown", "PageUp", "ArrowDown", "ArrowUp", "Tab"].includes(e.key)) browse(); }}
        onClick={() => setBrowsing(false)}>
        <div className="h-1/2" />
        {lyrics.map((line, i) => <Line key={i} line={line} active={index === i} translated={translated} />)}
        <div className="h-1/2" />
      </div>
      {browsing && (
        <button className="absolute bottom-1 left-1/2 -translate-x-1/2 flex items-center gap-2 rounded-full bg-black/70 text-sm text-white px-4 py-2 cursor-pointer"
          onClick={() => setBrowsing(false)}><LocateFixed className="size-4" />回到当前行</button>
      )}
    </div>
  );
}
