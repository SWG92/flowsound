import { useCallback, useRef, useState } from "react";
import {
  Check,
  Lock,
  LockOpen,
  Palette,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Type,
  X,
} from "lucide-react";
import { audioPlayer } from "@/lib/audio-player";
import { effectiveLyricTime } from "@/lib/lyric-time";
import { usePlayerStore } from "@/lib/store";
import {
  LYRICS_COLOR_PRESETS,
  LYRICS_SIZE_MAX,
  LYRICS_SIZE_MIN,
  LYRICS_SIZE_PRESETS,
  clampLyricsSize,
  loadFloatingLyricsPref,
  normalizeLyricsColor,
  saveFloatingLyricsPref,
  type FloatingLyricsPref,
} from "@/lib/floating-lyrics-pref";
import { FloatingKaraokeText } from "./player/floating-karaoke-text";

type ActivePanel = "color" | "size" | null;

/**
 * 网页端可拖动悬浮歌词条（产品线 Web 变体实现；与桌面端共享颜色/字号选择器与可随时解锁的锁定交互）。
 */
export function WebFloatingLyrics({ open, onClose }: { open: boolean; onClose: () => void }) {
  const song = usePlayerStore((s) => s.currentSong);
  const playing = usePlayerStore((s) => s.isPlaying);
  const lyrics = usePlayerStore((s) => s.lyrics);
  const idx = usePlayerStore((s) => s.currentLyricIndex);
  const showTrans = usePlayerStore((s) => s.lyricTrans);
  const speed = usePlayerStore((s) => s.speed);
  const lyricOffset = usePlayerStore((s) => s.lyricOffset);
  const pausedTime = usePlayerStore((s) => (!open || s.isPlaying ? 0 : s.currentTime));
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const prevSong = usePlayerStore((s) => s.prevSong);
  const nextSong = usePlayerStore((s) => s.nextSong);

  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [locked, setLocked] = useState(false);
  const [panel, setPanel] = useState<ActivePanel>(null);
  const [pref, setPref] = useState<FloatingLyricsPref>(() => loadFloatingLyricsPref(22));
  const dragRef = useRef<{ sx: number; sy: number; ox: number; oy: number } | null>(null);

  const getTime = useCallback(() => {
    const st = usePlayerStore.getState();
    const raw =
      st.isPlaying && audioPlayer.isPlaying()
        ? audioPlayer.getCurrentTime()
        : st.currentTime;
    return effectiveLyricTime(raw, st.speed, st.lyricOffset);
  }, [playing, speed, lyricOffset, pausedTime]);

  if (!open) return null;

  const updatePref = (patch: Partial<FloatingLyricsPref>) => {
    setPref((prev) => {
      const next: FloatingLyricsPref = {
        size: patch.size !== undefined ? clampLyricsSize(patch.size, prev.size) : prev.size,
        color: patch.color !== undefined ? normalizeLyricsColor(patch.color) : prev.color,
      };
      saveFloatingLyricsPref(next);
      return next;
    });
  };

  const cur = idx >= 0 ? lyrics[idx] : undefined;
  const nxt = idx >= 0 ? lyrics[idx + 1] : lyrics[0];
  const primary =
    cur?.text ||
    (song ? `${song.name} · ${song.artists.map((a) => a.name).join(" / ")}` : "FlowSound · 流动之声");
  const secondary = (showTrans && cur?.transText) || nxt?.text || "";
  const customHex = pref.color.startsWith("#") ? pref.color : "#ffffff";

  return (
    <div
      role="region"
      aria-label="悬浮歌词"
      onPointerDown={(e) => {
        if (locked || (e.target as HTMLElement).closest("button, input, label")) return;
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
      className={`group fixed left-1/2 bottom-[96px] z-[95] w-[min(660px,calc(100vw-32px))] rounded-2xl border border-white/15 bg-[#10121b]/82 text-white backdrop-blur-2xl shadow-[0_16px_48px_rgba(0,0,0,0.48)] px-5 py-2.5 select-none ${
        locked ? "cursor-default" : "cursor-grab active:cursor-grabbing"
      }`}
    >
      <div className="flex items-center justify-center gap-2 mb-1 text-white/65">
        {locked ? (
          <div className="w-full flex justify-center">
            <button
              type="button"
              aria-label="解锁悬浮歌词"
              onClick={() => setLocked(false)}
              className="inline-flex items-center gap-1.5 h-6 px-2.5 rounded-full bg-white/12 hover:bg-white/20 text-[11px] text-white cursor-pointer"
            >
              <LockOpen className="size-3 text-amber-300" />
              已锁定位置 · 点击解锁
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-1">
              <button
                type="button"
                title="歌词配色"
                aria-label="歌词配色"
                aria-expanded={panel === "color"}
                onClick={() => setPanel((p) => (p === "color" ? null : "color"))}
                className={`h-5.5 px-1.5 rounded-full inline-flex items-center gap-1 text-[10px] cursor-pointer ${
                  panel === "color" ? "bg-white/22 text-white" : "hover:bg-white/15 hover:text-white"
                }`}
              >
                <Palette className="size-3" />
                <span
                  className="size-2 rounded-full ring-1 ring-white/40"
                  style={{
                    background:
                      pref.color === "gradient"
                        ? "linear-gradient(135deg,#ff7aa2,#c4b5fd,#67e8f9)"
                        : pref.color,
                  }}
                />
              </button>
              <button
                type="button"
                title={`字号大小（当前 ${pref.size}px）`}
                aria-label="字号大小"
                aria-expanded={panel === "size"}
                onClick={() => setPanel((p) => (p === "size" ? null : "size"))}
                className={`h-5.5 px-1.5 rounded-full inline-flex items-center gap-0.5 text-[10px] tabular-nums cursor-pointer ${
                  panel === "size" ? "bg-white/22 text-white" : "hover:bg-white/15 hover:text-white"
                }`}
              >
                <Type className="size-3" />
                <span>{pref.size}</span>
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
              <span className="w-px h-3 bg-white/15 mx-0.5" />
              <button
                type="button"
                title="锁定位置"
                aria-label="锁定歌词位置"
                onClick={() => { setLocked(true); setPanel(null); }}
                className="size-5 rounded-full grid place-items-center hover:bg-white/15 hover:text-white cursor-pointer"
              >
                <Lock className="size-3" />
              </button>
              <button
                type="button"
                aria-label="关闭悬浮歌词"
                onClick={onClose}
                className="size-5 rounded-full grid place-items-center hover:bg-white/15 hover:text-rose-300 cursor-pointer"
              >
                <X className="size-3" />
              </button>
            </div>
        )}
      </div>

      {!locked && panel === "color" && (
        <div
          role="region"
          aria-label="选择歌词颜色"
          className="mb-2 flex flex-wrap items-center justify-center gap-2 px-3 py-1.5 rounded-xl bg-white/8 border border-white/12"
        >
          {LYRICS_COLOR_PRESETS.map((c) => {
            const active = pref.color === c.value;
            return (
              <button
                key={c.id}
                type="button"
                title={c.label}
                aria-label={c.label}
                aria-pressed={active}
                onClick={() => updatePref({ color: c.value })}
                className={`size-5 rounded-full grid place-items-center cursor-pointer transition-transform ${
                  active ? "scale-115 ring-2 ring-white" : "hover:scale-110 ring-1 ring-white/25"
                }`}
                style={{ background: c.swatch }}
              >
                {active && <Check className="size-3 text-[#10121a] stroke-[3]" />}
              </button>
            );
          })}
          <span className="w-px h-4 bg-white/15" />
          <label className="inline-flex items-center gap-1.5 text-[11px] text-white/80 hover:text-white cursor-pointer">
            <span>自定义</span>
            <input
              type="color"
              aria-label="自定义歌词颜色"
              value={customHex}
              onChange={(e) => updatePref({ color: e.target.value })}
              className="size-5 rounded-full border-0 bg-transparent p-0 cursor-pointer"
            />
          </label>
        </div>
      )}

      {!locked && panel === "size" && (
        <div
          role="region"
          aria-label="调整歌词字号"
          className="mb-2 flex items-center justify-center gap-2.5 px-3 py-1.5 rounded-xl bg-white/8 border border-white/12"
        >
          <div className="flex items-center gap-1">
            {LYRICS_SIZE_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                aria-pressed={pref.size === preset.size}
                onClick={() => updatePref({ size: preset.size })}
                className={`px-2 py-0.5 rounded-md text-[11px] cursor-pointer ${
                  pref.size === preset.size
                    ? "bg-white text-[#10121a] font-semibold"
                    : "bg-white/10 text-white/75 hover:text-white hover:bg-white/18"
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>
          <input
            type="range"
            aria-label="歌词字号滑块"
            min={LYRICS_SIZE_MIN}
            max={LYRICS_SIZE_MAX}
            step={1}
            value={pref.size}
            onChange={(e) => updatePref({ size: Number(e.target.value) })}
            className="w-28 h-1 accent-white cursor-pointer"
          />
          <span className="text-[11px] text-white/85 tabular-nums w-8 text-right">{pref.size}px</span>
        </div>
      )}

      <FloatingKaraokeText
        key={cur ? `${idx}-${cur.time}` : "fallback"}
        text={primary}
        syllables={cur?.syllables}
        endTime={cur?.endTime ?? nxt?.time}
        playing={playing}
        pref={pref}
        getTime={getTime}
        className="text-center font-bold tracking-wide truncate leading-snug py-0.5"
      />
      {secondary && (
        <p className="text-center text-xs text-white/70 truncate mt-0.5">{secondary}</p>
      )}
    </div>
  );
}
