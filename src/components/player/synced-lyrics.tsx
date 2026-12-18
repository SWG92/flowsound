"use client";

import { memo, useEffect, useRef, useState } from "react";
import { LocateFixed } from "lucide-react";
import { usePlayerStore } from "@/lib/store";
import { audioPlayer } from "@/lib/audio-player";
import type { LyricLine } from "@/lib/types";

// 普通 LRC 只有行时间，用相邻行估算。增强 LRC 优先使用原始音节。
function Karaoke({ line, end }: { line: LyricLine; end?: number }) {
  const root = useRef<HTMLElement>(null);
  const parts = line.syllables ?? Array.from(line.text, text => ({ text }));
  useEffect(() => {
    const nodes = root.current?.children;
    if (!nodes || !nodes.length || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const until = Math.min(end ?? Infinity, line.time + Math.min(9, Math.max(2, nodes.length * .36)));
    const duration = Math.max(.1, (until - line.time) / nodes.length);
    let frame = 0;
    let previous = -1;
    const draw = () => {
      const state = usePlayerStore.getState();
      const time = state.isPlaying && audioPlayer.getHowl()?.playing() ? audioPlayer.getCurrentTime() : state.currentTime;
      const words = line.syllables;
      let index = words ? 0 : Math.max(0, Math.min(nodes.length, 1 + Math.floor((time - line.time) / duration)));
      if (words) while (index < words.length && words[index].time <= time) index++;
      if (index !== previous) {
        for (let i = 0; i < nodes.length; i++) nodes[i].classList.toggle("lit", i < index);
        previous = index;
      }
      if (usePlayerStore.getState().isPlaying) frame = requestAnimationFrame(draw);
    };
    draw();
    const unsubscribe = usePlayerStore.subscribe((state, prev) => {
      if (state.isPlaying !== prev.isPlaying || (!state.isPlaying && state.currentTime !== prev.currentTime)) {
        cancelAnimationFrame(frame);
        draw();
      }
    });
    return () => { unsubscribe(); cancelAnimationFrame(frame); };
  }, [line, end]);
  return <strong ref={root} className="karaoke">{parts.map((part, i) => <i key={i}>{part.text}</i>)}</strong>;
}

const Line = memo(function Line({ line, active, translated, end }: {
  end?: number; line: LyricLine; active: boolean; translated: boolean;
}) {
  return (
    <button type="button" className="lyric-line" aria-current={active ? "true" : undefined}
      onClick={() => audioPlayer.seek(line.time)}>
      {active ? <Karaoke line={line} end={end} /> : line.text}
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
        {lyrics.map((line, i) => <Line key={i} line={line} end={lyrics[i + 1]?.time} active={index === i} translated={translated} />)}
        <div className="h-1/2" />
      </div>
      {browsing && (
        <button className="absolute bottom-1 left-1/2 -translate-x-1/2 flex items-center gap-2 rounded-full bg-black/70 text-sm text-white px-4 py-2 cursor-pointer"
          onClick={() => setBrowsing(false)}><LocateFixed className="size-4" />回到当前行</button>
      )}
    </div>
  );
}
