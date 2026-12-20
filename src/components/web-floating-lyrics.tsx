import { useRef, useState } from "react";
import { GripHorizontal, Minus, Pause, Play, Plus, SkipBack, SkipForward, X } from "lucide-react";
import { usePlayerStore } from "@/lib/store";

/**
 * 网页端可拖动磨砂悬浮歌词条（产品线 Web 变体实现；桌面端则使用独立透明置顶 OS 窗口）。
 */
export function WebFloatingLyrics({ open, onClose }: { open: boolean; onClose: () => void }) {
  const song = usePlayerStore((s) => s.currentSong);
  const playing = usePlayerStore((s) => s.isPlaying);
  const lyrics = usePlayerStore((s) => s.lyrics);
  const idx = usePlayerStore((s) => s.currentLyricIndex);
  const showTrans = usePlayerStore((s) => s.lyricTrans);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const prevSong = usePlayerStore((s) => s.prevSong);
  const nextSong = usePlayerStore((s) => s.nextSong);

  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [fontSize, setFontSize] = useState(18);
  const dragRef = useRef<{ sx: number; sy: number; ox: number; oy: number } | null>(null);

  if (!open) return null;

  const cur = idx >= 0 ? lyrics[idx] : undefined;
  const nxt = idx >= 0 ? lyrics[idx + 1] : lyrics[0];
  const primary = cur?.text || (song ? `${song.name} · ${song.artists.map((a) => a.name).join(" / ")}` : "FlowSound · 流动之声");
  const secondary = (showTrans && cur?.transText) || nxt?.text || "";

  return (
    <div
      role="region"
      aria-label="悬浮歌词"
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest("button")) return;
        dragRef.current = { sx: e.clientX, sy: e.clientY, ox: pos.x, oy: pos.y };
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const d = dragRef.current;
        if (!d) return;
        setPos({ x: d.ox + (e.clientX - d.sx), y: d.oy + (e.clientY - d.sy) });
      }}
      onPointerUp={() => { dragRef.current = null; }}
      onPointerCancel={() => { dragRef.current = null; }}
      style={{ transform: `translate(calc(-50% + ${pos.x}px), ${pos.y}px)` }}
      className="group fixed left-1/2 bottom-[92px] z-[95] w-[min(640px,calc(100vw-32px))] rounded-2xl border border-white/15 bg-[#10121b]/84 text-white backdrop-blur-2xl shadow-[0_16px_48px_rgba(0,0,0,0.48)] px-5 py-2.5 select-none cursor-grab active:cursor-grabbing"
    >
      <div className="flex items-center justify-between gap-2 mb-1 text-white/60">
        <span className="inline-flex items-center gap-1 text-[10px]">
          <GripHorizontal className="size-3" />悬浮歌词（可拖动）
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="缩小字号"
            title="缩小字号"
            onClick={() => setFontSize((s) => Math.max(14, s - 2))}
            className="size-5 rounded-full grid place-items-center hover:bg-white/15 hover:text-white cursor-pointer"
          >
            <Minus className="size-3" />
          </button>
          <button
            type="button"
            aria-label="放大字号"
            title="放大字号"
            onClick={() => setFontSize((s) => Math.min(26, s + 2))}
            className="size-5 rounded-full grid place-items-center hover:bg-white/15 hover:text-white cursor-pointer"
          >
            <Plus className="size-3" />
          </button>
          <span className="w-px h-3 bg-white/15 mx-0.5" />
          <button
            type="button"
            aria-label="上一首"
            onClick={prevSong}
            className="size-5 rounded-full grid place-items-center hover:bg-white/15 hover:text-white cursor-pointer"
          >
            <SkipBack className="size-3 fill-current" />
          </button>
          <button
            type="button"
            aria-label={playing ? "暂停" : "播放"}
            onClick={togglePlay}
            className="size-5 rounded-full grid place-items-center bg-white/90 text-[#10121b] hover:bg-white cursor-pointer"
          >
            {playing ? <Pause className="size-2.5 fill-current" /> : <Play className="size-2.5 fill-current ml-0.5" />}
          </button>
          <button
            type="button"
            aria-label="下一首"
            onClick={() => nextSong(false)}
            className="size-5 rounded-full grid place-items-center hover:bg-white/15 hover:text-white cursor-pointer"
          >
            <SkipForward className="size-3 fill-current" />
          </button>
          <button
            type="button"
            aria-label="关闭悬浮歌词"
            onClick={onClose}
            className="size-5 rounded-full grid place-items-center hover:bg-white/15 hover:text-rose-300 cursor-pointer ml-1"
          >
            <X className="size-3" />
          </button>
        </div>
      </div>

      <p className="text-center font-bold tracking-wide truncate leading-snug" style={{ fontSize }}>
        {primary}
      </p>
      {secondary && (
        <p className="text-center text-xs text-white/65 truncate mt-0.5">{secondary}</p>
      )}
    </div>
  );
}
