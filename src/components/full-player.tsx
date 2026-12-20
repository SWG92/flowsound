import { memo, useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  ListMusic,
  Heart,
  MessageCircle,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Repeat,
  Repeat1,
  Shuffle,
  Volume2,
  VolumeX,
  SlidersHorizontal,
  Loader2,
  LocateFixed,
  Music2,
  PictureInPicture2,
  Minus,
  Square,
  X,
  Sparkles,
  Disc3,
  Download,
  CheckCircle2,
} from "lucide-react";
import { usePlayerStore } from "@/lib/store";
import { audioPlayer } from "@/lib/audio-player";
import { songKey } from "@/lib/song-list";
import { PLATFORMS } from "@/lib/platforms/types";
import { coverImage, fallbackCover } from "@/lib/utils";
import {
  isTauri,
  setMiniMode,
  toggleDesktopLyrics,
  windowClose,
  windowMinimize,
  windowStartDragging,
  windowToggleMax,
} from "@/lib/backend";
import type { LyricLine, MusicPlatform, PlayMode } from "@/lib/types";
import { FluidWave } from "./fluid-wave";
import { ImmersiveBg } from "./immersive-bg";

function fmt(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  return `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;
}

const MODE_ICON: Record<PlayMode, typeof Repeat> = {
  list: Repeat,
  single: Repeat1,
  shuffle: Shuffle,
};

// 识别开头「作词/作曲/编曲/制作人/混音/出品」等元信息行，自动缩小弱化，不喧宾夺主
const CREDIT_RE =
  /^(?:作词|作曲|编曲|制作人?|混音|母带|和声|吉他|贝斯|鼓|弦乐|录音|监制|统筹|策划|出品|联合出品|OP|SP|词|曲|唱|演唱|原唱|翻唱|录音室|混音师|母带工程师)\s*[:：/]/i;

function isCreditLine(text: string): boolean {
  return CREDIT_RE.test(text.trim());
}

/**
 * 60fps 丝滑卡拉 OK 渲染器：
 * - 含真实逐字时间戳（网易云 YRC / 增强 LRC）：按音节以 CSS 变量 --p (0%..100%) 与 --lift 连续渐变上浮，长音柔和发光；
 * - 仅普通逐行 LRC（无 syllables）：整行连续液态扫光 --line-p，彻底告别「一顿一顿」的假跳字。
 */
function KaraokeLine({ line, end }: { line: LyricLine; end?: number }) {
  const sylWrapRef = useRef<HTMLSpanElement>(null);
  const sweepRef = useRef<HTMLSpanElement>(null);
  const syllables = line.syllables;

  useEffect(() => {
    const reduced =
      typeof window !== "undefined" &&
      (window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
        document.documentElement.classList.contains("performance"));

    if (syllables && syllables.length > 0) {
      const nodes = sylWrapRef.current?.children;
      if (!nodes?.length) return;
      if (reduced) {
        for (let i = 0; i < nodes.length; i++) {
          const el = nodes[i] as HTMLElement;
          el.style.setProperty("--p", "100%");
          el.style.setProperty("--lift", "0px");
        }
        return;
      }

      let frame = 0;
      const draw = () => {
        const st = usePlayerStore.getState();
        const time =
          st.isPlaying && audioPlayer.isPlaying()
            ? audioPlayer.getCurrentTime() + 0.08
            : st.currentTime + 0.08;
        for (let i = 0; i < syllables.length && i < nodes.length; i++) {
          const sy = syllables[i];
          const nextTime = syllables[i + 1]?.time ?? line.endTime ?? end ?? sy.time + 0.45;
          const dur = Math.max(0.08, sy.duration ?? Math.min(1.6, nextTime - sy.time));
          const progress = Math.max(0, Math.min(1, (time - sy.time) / dur));
          const el = nodes[i] as HTMLElement;
          el.style.setProperty("--p", `${(progress * 100).toFixed(1)}%`);
          // 柔和呼吸上浮：唱到中段微抬 -1.8px，落音轻回 -0.4px
          const lift = progress <= 0 ? 0 : progress < 1 ? -1.8 * Math.sin(progress * Math.PI * 0.72) : -0.4;
          el.style.setProperty("--lift", `${lift.toFixed(2)}px`);
        }
        if (st.isPlaying) frame = requestAnimationFrame(draw);
      };
      draw();
      const unsub = usePlayerStore.subscribe((s, p) => {
        if (s.isPlaying !== p.isPlaying || (!s.isPlaying && s.currentTime !== p.currentTime)) {
          cancelAnimationFrame(frame);
          draw();
        }
      });
      return () => {
        unsub();
        cancelAnimationFrame(frame);
      };
    }

    const sweepEl = sweepRef.current;
    if (!sweepEl) return;
    if (reduced) {
      sweepEl.style.setProperty("--line-p", "100%");
      return;
    }

    const lineEnd = line.endTime ?? (end !== undefined && end > line.time ? Math.min(end, line.time + 9.5) : line.time + 4.5);
    const lineDur = Math.max(0.8, lineEnd - line.time);
    let frame = 0;
    const draw = () => {
      const st = usePlayerStore.getState();
      const time =
        st.isPlaying && audioPlayer.isPlaying()
          ? audioPlayer.getCurrentTime() + 0.08
          : st.currentTime + 0.08;
      const p = Math.max(0, Math.min(1, (time - line.time) / lineDur));
      sweepEl.style.setProperty("--line-p", `${(p * 112 - 12).toFixed(1)}%`);
      if (st.isPlaying) frame = requestAnimationFrame(draw);
    };
    draw();
    const unsub = usePlayerStore.subscribe((s, p) => {
      if (s.isPlaying !== p.isPlaying || (!s.isPlaying && s.currentTime !== p.currentTime)) {
        cancelAnimationFrame(frame);
        draw();
      }
    });
    return () => {
      unsub();
      cancelAnimationFrame(frame);
    };
  }, [line, end, syllables]);

  if (syllables && syllables.length > 0) {
    return (
      <span ref={sylWrapRef} className="fs-karaoke-syl">
        {syllables.map((sy, i) => (
          <span
            key={i}
            className="fs-syl"
            data-long={sy.duration && sy.duration >= 0.65 ? "true" : undefined}
          >
            {sy.text}
          </span>
        ))}
      </span>
    );
  }

  return (
    <span ref={sweepRef} className="fs-karaoke-sweep">
      {line.text}
    </span>
  );
}

/** 间奏 / 长前奏呼吸三点指示器 */
function InterludeDots({ start, end }: { start: number; end: number }) {
  const dotsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let frame = 0;
    const dur = Math.max(0.5, end - start);
    const draw = () => {
      const st = usePlayerStore.getState();
      const nodes = dotsRef.current?.children;
      if (nodes && nodes.length === 3) {
        const time =
          st.isPlaying && audioPlayer.isPlaying()
            ? audioPlayer.getCurrentTime()
            : st.currentTime;
        const p = Math.max(0, Math.min(1, (time - start) / dur));
        for (let i = 0; i < 3; i++) {
          const el = nodes[i] as HTMLElement;
          const threshold = i / 3;
          const lit = p >= threshold;
          el.dataset.lit = lit ? "true" : "false";
          el.style.opacity = lit ? "0.92" : "0.24";
          el.style.animationDelay = `${i * 0.22}s`;
        }
      }
      if (st.isPlaying) frame = requestAnimationFrame(draw);
    };
    draw();
    const unsub = usePlayerStore.subscribe((s, p) => {
      if (s.isPlaying !== p.isPlaying) {
        cancelAnimationFrame(frame);
        draw();
      }
    });
    return () => {
      unsub();
      cancelAnimationFrame(frame);
    };
  }, [start, end]);

  return (
    <div
      ref={dotsRef}
      aria-label="间奏中"
      className="flex items-center gap-2.5 px-2 py-4"
    >
      <span className="fs-interlude-dot" />
      <span className="fs-interlude-dot" />
      <span className="fs-interlude-dot" />
    </div>
  );
}

const LyricRow = memo(function LyricRow({
  line,
  end,
  active,
  distance,
  past,
  credit,
  showTrans,
}: {
  line: LyricLine;
  end?: number;
  active: boolean;
  distance: number;
  past: boolean;
  credit: boolean;
  showTrans: boolean;
}) {
  const depth = active ? 0 : Math.min(4, distance);
  return (
    <button
      type="button"
      className="fs-lyric-line"
      aria-current={active ? "true" : undefined}
      data-past={past ? "true" : undefined}
      data-credit={credit ? "true" : undefined}
      data-depth={depth}
      onClick={() => audioPlayer.seek(line.time)}
    >
      {active ? <KaraokeLine line={line} end={end} /> : line.text}
      {showTrans && line.transText && <span className="fs-lyric-trans">{line.transText}</span>}
    </button>
  );
});

interface FullPlayerProps {
  onOpenEQ: () => void;
  onOpenComments?: () => void;
  floatingLyricsOn?: boolean;
  onToggleFloatingLyrics?: () => void;
}

export function FullPlayer({
  onOpenEQ,
  onOpenComments,
  floatingLyricsOn = false,
  onToggleFloatingLyrics,
}: FullPlayerProps) {
  const open = usePlayerStore((s) => s.showFullPlayer);
  const setOpen = usePlayerStore((s) => s.setShowFullPlayer);
  const currentSong = usePlayerStore((s) => s.currentSong);
  const audioSource = usePlayerStore((s) => s.audioSource);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const isLoading = usePlayerStore((s) => s.isLoading);
  const currentTime = usePlayerStore((s) => s.currentTime);
  const duration = usePlayerStore((s) => s.duration);
  const volume = usePlayerStore((s) => s.volume);
  const playMode = usePlayerStore((s) => s.playMode);
  const lyrics = usePlayerStore((s) => s.lyrics);
  const lyricsLoading = usePlayerStore((s) => s.lyricsLoading);
  const lyricIdx = usePlayerStore((s) => s.currentLyricIndex);
  const lyricTrans = usePlayerStore((s) => s.lyricTrans);
  const showQueue = usePlayerStore((s) => s.showQueue);
  const hasCustom = usePlayerStore((s) => !!s.sourcesConfig.customSourceUrl.trim());
  const fav = usePlayerStore((s) => (s.currentSong ? s.favoriteKeys.includes(songKey(s.currentSong)) : false));
  const isDownloaded = usePlayerStore((s) => (s.currentSong ? s.downloadedKeys.includes(songKey(s.currentSong)) : false));
  const isDownloading = usePlayerStore((s) => (s.currentSong ? s.downloadingKeys.includes(songKey(s.currentSong)) : false));
  const downloadSong = usePlayerStore((s) => s.downloadSong);

  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const nextSong = usePlayerStore((s) => s.nextSong);
  const prevSong = usePlayerStore((s) => s.prevSong);
  const setPlayMode = usePlayerStore((s) => s.setPlayMode);
  const setVolume = usePlayerStore((s) => s.setVolume);
  const toggleMute = usePlayerStore((s) => s.toggleMute);
  const toggleFavorite = usePlayerStore((s) => s.toggleFavorite);
  const setLyricTrans = usePlayerStore((s) => s.setLyricTrans);
  const setShowQueue = usePlayerStore((s) => s.setShowQueue);
  const switchSource = usePlayerStore((s) => s.switchSource);
  const setMiniStore = usePlayerStore((s) => s.setMiniMode);

  const [draggingTime, setDraggingTime] = useState<number | null>(null);
  const [browsing, setBrowsing] = useState(false);
  const [mobileTab, setMobileTab] = useState<"cover" | "lyrics">("lyrics");
  const [sourceMenu, setSourceMenu] = useState(false);
  const [zenMode, setZenMode] = useState(false);
  const [headerIdle, setHeaderIdle] = useState(false);
  const [vinylMode, setVinylMode] = useState(() => {
    try { return localStorage.getItem("flowsound_vinyl_mode") === "1"; } catch { return false; }
  });

  const viewportRef = useRef<HTMLDivElement>(null);
  const auraRef = useRef<HTMLDivElement>(null);
  const browseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const springRaf = useRef<number>(0);
  const springVel = useRef<number>(0);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const toggleVinyl = () => {
    setVinylMode((prev) => {
      const next = !prev;
      try { localStorage.setItem("flowsound_vinyl_mode", next ? "1" : "0"); } catch { /* ignore */ }
      return next;
    });
  };

  const coverUrl = currentSong
    ? (currentSong.platform === "local" ? currentSong.album?.picUrl : coverImage(currentSong, 640))
    : null;

  const currentKey = currentSong ? songKey(currentSong) : "";
  useEffect(() => {
    setBrowsing(false);
    setSourceMenu(false);
  }, [currentKey]);

  useEffect(() => {
    if (!open) {
      setZenMode(false);
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const inInput = el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
      if (e.key === "Escape") {
        if (zenMode) setZenMode(false);
        else if (usePlayerStore.getState().showQueue) setShowQueue(false);
        else setOpen(false);
        return;
      }
      if (!inInput && e.key.toLowerCase() === "z" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (usePlayerStore.getState().lyrics.length > 0) {
          e.preventDefault();
          setZenMode((v) => !v);
        }
      } else if (!inInput && e.key.toLowerCase() === "v" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        toggleVinyl();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, zenMode, setOpen, setShowQueue]);

  // 弹簧物理平滑滚动：切行带真实惯性与柔和减速，彻底告别浏览器默认 smooth 的生硬顿挫
  useEffect(() => {
    const box = viewportRef.current;
    if (!open || !box || browsing) {
      if (springRaf.current) {
        cancelAnimationFrame(springRaf.current);
        springRaf.current = 0;
      }
      return;
    }
    const target =
      box.querySelector<HTMLElement>('[aria-current="true"]') ??
      box.querySelector<HTMLElement>(".fs-lyric-line");
    if (!target) return;

    const maxScroll = Math.max(0, box.scrollHeight - box.clientHeight);
    const desiredTop = Math.max(0, Math.min(maxScroll, target.offsetTop - box.clientHeight * 0.36));

    const reduced =
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
      document.documentElement.classList.contains("performance");
    if (reduced || lyricIdx < 0) {
      box.scrollTop = desiredTop;
      springVel.current = 0;
      return;
    }

    if (springRaf.current) cancelAnimationFrame(springRaf.current);
    let lastTs = performance.now();
    const stiffness = 135;
    const damping = 22;

    const step = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      const cur = box.scrollTop;
      const disp = cur - desiredTop;
      const acc = -stiffness * disp - damping * springVel.current;
      springVel.current += acc * dt;
      const next = cur + springVel.current * dt;
      box.scrollTop = next;
      if (Math.abs(next - desiredTop) < 0.4 && Math.abs(springVel.current) < 0.4) {
        box.scrollTop = desiredTop;
        springVel.current = 0;
        springRaf.current = 0;
        return;
      }
      springRaf.current = requestAnimationFrame(step);
    };
    springRaf.current = requestAnimationFrame(step);

    return () => {
      if (springRaf.current) {
        cancelAnimationFrame(springRaf.current);
        springRaf.current = 0;
      }
    };
  }, [open, lyricIdx, lyrics, lyricTrans, browsing, zenMode]);

  // 播放中鼠标静止 3.5s 后顶栏柔和淡隐，移动鼠标立即唤醒
  useEffect(() => {
    if (!open || !isPlaying) {
      setHeaderIdle(false);
      if (idleTimer.current) {
        clearTimeout(idleTimer.current);
        idleTimer.current = null;
      }
      return;
    }
    const scheduleIdle = () => {
      setHeaderIdle(false);
      if (idleTimer.current) clearTimeout(idleTimer.current);
      idleTimer.current = setTimeout(() => setHeaderIdle(true), 3500);
    };
    scheduleIdle();
    window.addEventListener("pointermove", scheduleIdle, { passive: true });
    return () => {
      window.removeEventListener("pointermove", scheduleIdle);
      if (idleTimer.current) {
        clearTimeout(idleTimer.current);
        idleTimer.current = null;
      }
    };
  }, [open, isPlaying]);

  useEffect(
    () => () => {
      if (browseTimer.current) clearTimeout(browseTimer.current);
      if (springRaf.current) cancelAnimationFrame(springRaf.current);
      if (idleTimer.current) clearTimeout(idleTimer.current);
    },
    []
  );

  if (!open || !currentSong) return null;

  const markBrowsing = () => {
    if (springRaf.current) {
      cancelAnimationFrame(springRaf.current);
      springRaf.current = 0;
      springVel.current = 0;
    }
    setBrowsing(true);
    if (browseTimer.current) clearTimeout(browseTimer.current);
    browseTimer.current = setTimeout(() => setBrowsing(false), 5500);
  };

  const cycleMode = () => {
    const order: PlayMode[] = ["list", "single", "shuffle"];
    setPlayMode(order[(order.indexOf(playMode) + 1) % order.length]);
  };

  const ModeIcon = MODE_ICON[playMode];
  const displayTime = draggingTime ?? currentTime;
  const pct = duration > 0 ? Math.min(100, (displayTime / duration) * 100) : 0;
  const hasLyrics = lyrics.length > 0;
  const hasTrans = lyrics.some((l) => l.transText);
  const activePlat = (audioSource?.platform || currentSong.platform || "netease") as MusicPlatform;
  const sourceChoices: MusicPlatform[] = hasCustom
    ? ["netease", "qq", "kugou", "bilibili", "custom"]
    : ["netease", "qq", "kugou", "bilibili"];
  const desktop = isTauri();
  const inZen = zenMode && hasLyrics;
  const introGap =
    hasLyrics && lyricIdx < 0 && lyrics[0].time >= 4.5 && currentTime < lyrics[0].time - 0.1
      ? { start: 0, end: lyrics[0].time }
      : null;
  const curLineObj = lyricIdx >= 0 ? lyrics[lyricIdx] : undefined;
  const nextLineObj = lyricIdx >= 0 ? lyrics[lyricIdx + 1] : undefined;
  const curLineEnd = curLineObj ? curLineObj.endTime ?? curLineObj.time + 3.5 : 0;
  const interludeGap =
    curLineObj &&
    nextLineObj &&
    nextLineObj.time - curLineEnd >= 5 &&
    currentTime >= curLineEnd &&
    currentTime < nextLineObj.time - 0.1
      ? { start: curLineEnd, end: nextLineObj.time }
      : null;

  return (
    <div className="fixed inset-0 z-[90] flex flex-col overflow-hidden bg-[#0b0c12] text-white select-none">
      {/* MineRadio / AMLL 式动态取色流体极光 + 柔光浮光粒子画布背景 */}
      <ImmersiveBg coverUrl={coverUrl} playing={isPlaying} />
      {coverUrl && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden opacity-24 mix-blend-soft-light">
          <img
            src={coverUrl}
            onError={fallbackCover}
            alt=""
            className="fs-mesh-a absolute -inset-[20%] w-[140%] h-[140%] object-cover blur-[86px] saturate-[1.5]"
          />
        </div>
      )}
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_24%_46%,rgba(255,255,255,0.05),rgba(0,0,0,0.28)_68%,rgba(0,0,0,0.58)_100%)]" />

      {/* Liquid Glass 极简通透顶栏（播放静置 3.5s 后自动柔隐，悬停/移鼠即刻唤醒） */}
      <header
        className={`relative z-20 h-14 shrink-0 flex items-center justify-between px-6 transition-opacity duration-500 hover:opacity-100 ${
          inZen ? "opacity-0 hover:opacity-100" : headerIdle ? "opacity-35" : "opacity-100"
        }`}
        onMouseDown={(e) => {
          if (!desktop) return;
          if ((e.target as HTMLElement).closest("button")) return;
          if (e.buttons === 1) {
            if (e.detail === 2) void windowToggleMax();
            else void windowStartDragging();
          }
        }}
      >
        <button
          type="button"
          title="收起全屏"
          onClick={() => { setShowQueue(false); setOpen(false); }}
          className="size-9 rounded-full grid place-items-center bg-white/[0.08] hover:bg-white/[0.16] border border-white/[0.12] text-white/85 hover:text-white backdrop-blur-2xl transition-colors cursor-pointer"
        >
          <ChevronDown className="size-5" />
        </button>

        <div className="flex items-center gap-1.5">
          {hasLyrics && (
            <div className="flex md:hidden items-center bg-white/10 rounded-full p-0.5 text-xs backdrop-blur-md">
              <button
                type="button"
                onClick={() => setMobileTab("cover")}
                className={`px-3 py-1 rounded-full cursor-pointer transition-colors ${mobileTab === "cover" ? "bg-white/25 text-white font-medium" : "text-white/60"}`}
              >
                封面
              </button>
              <button
                type="button"
                onClick={() => setMobileTab("lyrics")}
                className={`px-3 py-1 rounded-full cursor-pointer transition-colors ${mobileTab === "lyrics" ? "bg-white/25 text-white font-medium" : "text-white/60"}`}
              >
                歌词
              </button>
            </div>
          )}
          <span className="hidden md:inline-block text-[11px] font-medium tracking-[0.14em] uppercase text-white/45 truncate max-w-sm">
            {currentSong.album?.name || "NOW PLAYING"}
          </span>
        </div>

        <div className="flex items-center gap-1.5 relative">
          {!inZen && (
            <button
              type="button"
              onClick={toggleVinyl}
              title={vinylMode ? "切换经典封面 (V)" : "切换黑胶唱片模式 (V)"}
              aria-pressed={vinylMode}
              className={`h-8 px-2.5 rounded-full inline-flex items-center gap-1 text-xs font-medium cursor-pointer transition-colors backdrop-blur-2xl border ${
                vinylMode ? "bg-white/22 border-white/25 text-white" : "bg-white/[0.08] border-white/[0.12] text-white/75 hover:text-white hover:bg-white/[0.16]"
              }`}
            >
              <Disc3 className={`size-3.5 ${vinylMode && isPlaying ? "animate-spin" : ""}`} style={{ animationDuration: "6s" }} />
              <span className="hidden sm:inline">{vinylMode ? "黑胶" : "封面"}</span>
            </button>
          )}
          {hasLyrics && (
            <button
              type="button"
              onClick={() => setZenMode((v) => !v)}
              title={inZen ? "退出纯净模式 (Z)" : "纯净歌词模式 (Z)"}
              aria-pressed={inZen}
              className={`h-8 px-2.5 rounded-full inline-flex items-center gap-1 text-xs font-medium cursor-pointer transition-colors backdrop-blur-2xl border ${
                inZen ? "bg-white/22 border-white/25 text-white" : "bg-white/[0.08] border-white/[0.12] text-white/75 hover:text-white hover:bg-white/[0.16]"
              }`}
            >
              <Sparkles className="size-3.5" />
              <span className="hidden sm:inline">{inZen ? "退出纯净" : "纯净"}</span>
            </button>
          )}
          {hasLyrics && hasTrans && (
            <button
              type="button"
              onClick={() => setLyricTrans(!lyricTrans)}
              title={lyricTrans ? "隐藏译文" : "显示译文"}
              className={`h-8 px-2.5 rounded-full text-xs font-medium cursor-pointer transition-colors backdrop-blur-2xl border ${
                lyricTrans ? "bg-white/20 border-white/24 text-white" : "bg-white/[0.08] border-white/[0.12] text-white/65 hover:text-white hover:bg-white/[0.16]"
              }`}
            >
              译
            </button>
          )}
          <button
            type="button"
            title={floatingLyricsOn ? "隐藏悬浮歌词窗" : "开启悬浮歌词窗"}
            aria-pressed={floatingLyricsOn}
            onClick={() => {
              if (onToggleFloatingLyrics) onToggleFloatingLyrics();
              else if (desktop) void toggleDesktopLyrics();
            }}
            className={`h-8 px-2.5 rounded-full text-xs font-medium cursor-pointer transition-colors backdrop-blur-2xl border ${
              floatingLyricsOn ? "bg-white/22 border-white/25 text-white" : "bg-white/[0.08] border-white/[0.12] text-white/75 hover:text-white hover:bg-white/[0.16]"
            }`}
          >
            词
          </button>
          <button
            type="button"
            aria-label="播放队列"
            title="播放队列"
            onClick={() => setShowQueue(!showQueue)}
            className={`size-9 rounded-full grid place-items-center cursor-pointer transition-colors backdrop-blur-2xl border ${
              showQueue ? "bg-white/22 border-white/25 text-white" : "bg-white/[0.08] border-white/[0.12] text-white/80 hover:text-white hover:bg-white/[0.16]"
            }`}
          >
            <ListMusic className="size-4" />
          </button>

          {desktop && (
            <div className="flex items-center gap-0.5 ml-2 pl-2 border-l border-white/12">
              <button
                type="button"
                title="迷你播放器"
                onClick={() => void setMiniMode(true).then(setMiniStore)}
                className="size-8 rounded-md grid place-items-center text-white/65 hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <PictureInPicture2 className="size-3.5" />
              </button>
              <button
                type="button"
                title="最小化"
                onClick={() => void windowMinimize()}
                className="size-8 rounded-md grid place-items-center text-white/65 hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <Minus className="size-3.5" />
              </button>
              <button
                type="button"
                title="最大化"
                onClick={() => void windowToggleMax()}
                className="size-8 rounded-md grid place-items-center text-white/65 hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <Square className="size-3" />
              </button>
              <button
                type="button"
                title="关闭"
                onClick={() => void windowClose()}
                className="size-8 rounded-md grid place-items-center text-white/65 hover:text-white hover:bg-rose-600 cursor-pointer"
              >
                <X className="size-4" />
              </button>
            </div>
          )}
        </div>
      </header>

      {/* 主舞台 */}
      <div className="relative z-10 flex-1 min-h-0 flex items-center justify-center px-6 md:px-14 pb-8">
        <div
          className={`w-full h-full grid items-center ${
            inZen
              ? "max-w-[820px] grid-cols-1"
              : hasLyrics
                ? "max-w-[1160px] grid-cols-1 md:grid-cols-[minmax(280px,368px)_minmax(360px,1fr)] gap-10 lg:gap-20"
                : "max-w-[1160px] grid-cols-1 place-items-center"
          }`}
        >
          {/* 左栏：呼吸封面 + 实时流光声波 + 玻璃感细腻播控 */}
          {!inZen && (
          <div
            className={`w-full max-w-[368px] mx-auto flex flex-col ${
              hasLyrics && mobileTab === "lyrics" ? "hidden md:flex" : "flex"
            }`}
          >
            <div className="relative">
              {coverUrl && (
                <div
                  ref={auraRef}
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-4 w-[calc(100%-2rem)] h-[calc(100%-2rem)] rounded-full overflow-hidden blur-3xl opacity-50 transition-opacity duration-300"
                >
                  <img
                    src={coverUrl}
                    alt=""
                    className="w-full h-full object-cover scale-110"
                  />
                </div>
              )}

              {vinylMode ? (
                <button
                  type="button"
                  onClick={toggleVinyl}
                  title="点击切换经典封面 (V)"
                  className="relative w-full aspect-square grid place-items-center cursor-pointer group"
                >
                  {/* 金属质感唱针：播放落针、暂停优雅抬起 */}
                  <svg
                    viewBox="0 0 120 140"
                    aria-hidden="true"
                    className={`pointer-events-none absolute -top-3 right-2 z-20 w-[30%] drop-shadow-[0_6px_12px_rgba(0,0,0,0.65)] origin-[78%_14%] transition-transform duration-700 ease-out ${
                      isPlaying ? "rotate-[6deg]" : "-rotate-[22deg]"
                    }`}
                  >
                    <circle cx="94" cy="20" r="14" fill="#2a2b34" stroke="rgba(255,255,255,0.28)" strokeWidth="2" />
                    <circle cx="94" cy="20" r="6" fill="#d4d4dc" />
                    <path d="M92 26 L76 86 L46 116" fill="none" stroke="#e4e4ec" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" />
                    <rect x="35" y="109" width="18" height="10" rx="3" transform="rotate(-44 44 114)" fill="#f4f4f8" />
                  </svg>

                  {/* 旋转黑胶盘面（暂停时平滑停在当前角度，不回跳） */}
                  <div
                    className="fs-vinyl-disc relative w-[92%] aspect-square rounded-full grid place-items-center shadow-[0_28px_72px_rgba(0,0,0,0.72)] ring-1 ring-white/15"
                    style={{ animationPlayState: isPlaying ? "running" : "paused" }}
                  >
                    <div className="w-[62%] aspect-square rounded-full overflow-hidden ring-4 ring-[#101016] shadow-inner bg-[#0c0d14]">
                      {coverUrl ? (
                        <img src={coverUrl} onError={fallbackCover} alt={currentSong.name} className="w-full h-full object-cover" />
                      ) : (
                        <div className="w-full h-full grid place-items-center text-white/30">
                          <Music2 className="size-14" />
                        </div>
                      )}
                    </div>
                    <span className="pointer-events-none absolute size-3.5 rounded-full bg-[#121218] ring-2 ring-white/25" />
                  </div>
                </button>
              ) : (
                <div
                  onDoubleClick={toggleVinyl}
                  title="双击切换黑胶唱片模式 (V)"
                  className={`relative w-full aspect-square rounded-[20px] overflow-hidden bg-white/5 shadow-[0_32px_80px_rgba(0,0,0,0.62)] ring-1 ring-white/15 transition-transform duration-700 ease-out cursor-pointer ${
                    isPlaying ? "scale-100" : "scale-[0.93]"
                  }`}
                >
                  {coverUrl ? (
                    <img src={coverUrl} onError={fallbackCover} alt={currentSong.name} className="w-full h-full object-cover" />
                  ) : (
                    <div className="w-full h-full grid place-items-center text-white/30">
                      <Music2 className="size-16" />
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* 歌名 + 歌手 + 收藏/评论 */}
            <div className="mt-7 flex items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <h2 className="text-[21px] font-semibold tracking-tight text-white truncate">
                  {currentSong.name}
                </h2>
                <div className="flex items-center gap-2 mt-1 relative">
                  {currentSong.platform !== "local" ? (
                    <button
                      type="button"
                      onClick={() => setSourceMenu((v) => !v)}
                      className="shrink-0 text-[10px] leading-none px-1.5 py-1 rounded-md bg-white/[0.11] hover:bg-white/[0.2] text-white/85 backdrop-blur-sm cursor-pointer transition-colors"
                    >
                      {PLATFORMS[activePlat]?.short ?? activePlat}
                    </button>
                  ) : (
                    <span className="shrink-0 text-[10px] leading-none px-1.5 py-1 rounded-md bg-white/15 text-white/90">
                      {currentSong.format || "本地"}
                    </span>
                  )}
                  <span className="text-[13.5px] text-white/65 truncate">
                    {currentSong.artists?.map((a) => a.name).join(" / ")}
                  </span>

                  {sourceMenu && (
                    <>
                      <div className="fixed inset-0 z-30" onClick={() => setSourceMenu(false)} />
                      <div className="absolute left-0 bottom-full mb-2 w-32 rounded-xl border border-white/15 bg-[#181822]/92 backdrop-blur-2xl shadow-2xl p-1 z-40">
                        {sourceChoices.map((p) => (
                          <button
                            key={p}
                            type="button"
                            onClick={() => { setSourceMenu(false); void switchSource(p); }}
                            className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs cursor-pointer ${
                              activePlat === p ? "bg-white/20 text-white font-medium" : "text-white/75 hover:bg-white/10"
                            }`}
                          >
                            {PLATFORMS[p].name}
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  title={fav ? "取消收藏" : "收藏"}
                  onClick={() => toggleFavorite(currentSong)}
                  className={`size-9 rounded-full grid place-items-center cursor-pointer transition-colors ${
                    fav ? "text-rose-400 bg-white/12" : "text-white/65 hover:text-white hover:bg-white/10"
                  }`}
                >
                  <Heart className={`size-[18px] ${fav ? "fill-current" : ""}`} />
                </button>
                {currentSong.platform !== "local" && (
                  <button
                    type="button"
                    disabled={isDownloading}
                    title={isDownloaded ? "已离线下载（断网可播）" : isDownloading ? "正在下载…" : "下载到本地离线听"}
                    onClick={() => void downloadSong(currentSong)}
                    className={`size-9 rounded-full grid place-items-center cursor-pointer transition-colors ${
                      isDownloaded
                        ? "text-emerald-400 bg-white/12"
                        : "text-white/65 hover:text-white hover:bg-white/10"
                    }`}
                  >
                    {isDownloading ? (
                      <Loader2 className="size-[17px] animate-spin" />
                    ) : isDownloaded ? (
                      <CheckCircle2 className="size-[18px]" />
                    ) : (
                      <Download className="size-[17px]" />
                    )}
                  </button>
                )}
                {currentSong.platform !== "local" && onOpenComments && (
                  <button
                    type="button"
                    title="评论"
                    onClick={onOpenComments}
                    className="size-9 rounded-full grid place-items-center text-white/65 hover:text-white hover:bg-white/10 cursor-pointer transition-colors"
                  >
                    <MessageCircle className="size-[18px]" />
                  </button>
                )}
              </div>
            </div>

            {/* 实时流光声波可视化 + 同步驱动封面呼吸光环 */}
            <div className="mt-4">
              <FluidWave playing={isPlaying} height={30} auraRef={auraRef} />
            </div>

            {/* 细腻进度条 */}
            <div className="mt-2">
              <div className="fs-range-wrap flex items-center h-4">
                <input
                  type="range"
                  aria-label="全屏播放进度"
                  min={0}
                  max={duration || 1}
                  step={0.1}
                  value={displayTime}
                  onPointerDown={() => audioPlayer.setSeeking(true)}
                  onChange={(e) => setDraggingTime(Number(e.target.value))}
                  onPointerUp={(e) => {
                    const v = Number((e.target as HTMLInputElement).value);
                    audioPlayer.seek(v);
                    audioPlayer.setSeeking(false);
                    setDraggingTime(null);
                  }}
                  onPointerCancel={() => {
                    audioPlayer.setSeeking(false);
                    setDraggingTime(null);
                  }}
                  onBlur={() => {
                    if (draggingTime !== null) {
                      audioPlayer.seek(draggingTime);
                      audioPlayer.setSeeking(false);
                      setDraggingTime(null);
                    }
                  }}
                  onKeyUp={(e) => {
                    if (e.key.startsWith("Arrow")) {
                      audioPlayer.seek(Number((e.target as HTMLInputElement).value));
                      audioPlayer.setSeeking(false);
                      setDraggingTime(null);
                    }
                  }}
                  style={{
                    background: `linear-gradient(to right, rgba(255,255,255,0.92) ${pct}%, rgba(255,255,255,0.18) ${pct}%)`,
                  }}
                  className="fs-range w-full h-[3.5px] rounded-full"
                />
              </div>
              <div className="flex justify-between text-[11px] tabular-nums text-white/45 mt-1">
                <span>{fmt(displayTime)}</span>
                <span>{fmt(duration)}</span>
              </div>
            </div>

            {/* 对称柔和播控行 */}
            <div className="mt-4 flex items-center justify-between">
              <button
                type="button"
                title="切换播放模式"
                onClick={cycleMode}
                className={`size-9 rounded-full grid place-items-center cursor-pointer transition-colors ${
                  playMode === "list" ? "text-white/55 hover:text-white hover:bg-white/10" : "text-white bg-white/15"
                }`}
              >
                <ModeIcon className="size-4" />
              </button>

              <div className="flex items-center gap-6">
                <button
                  type="button"
                  aria-label="上一首"
                  onClick={prevSong}
                  className="size-10 rounded-full grid place-items-center text-white/85 hover:text-white hover:bg-white/10 active:scale-95 cursor-pointer transition-all"
                >
                  <SkipBack className="size-5 fill-current" />
                </button>
                <button
                  type="button"
                  aria-label={isPlaying ? "暂停" : "播放"}
                  onClick={togglePlay}
                  className="size-[52px] rounded-full grid place-items-center bg-white/95 text-[#101015] hover:bg-white hover:scale-105 active:scale-95 shadow-[0_8px_28px_rgba(0,0,0,0.38)] cursor-pointer transition-all"
                >
                  {isLoading ? (
                    <Loader2 className="size-5 animate-spin" />
                  ) : isPlaying ? (
                    <Pause className="size-5 fill-current" />
                  ) : (
                    <Play className="size-5 fill-current ml-0.5" />
                  )}
                </button>
                <button
                  type="button"
                  aria-label="下一首"
                  onClick={() => nextSong(false)}
                  className="size-10 rounded-full grid place-items-center text-white/85 hover:text-white hover:bg-white/10 active:scale-95 cursor-pointer transition-all"
                >
                  <SkipForward className="size-5 fill-current" />
                </button>
              </div>

              <button
                type="button"
                title="均衡器"
                onClick={onOpenEQ}
                className="size-9 rounded-full grid place-items-center text-white/55 hover:text-white hover:bg-white/10 cursor-pointer transition-colors"
              >
                <SlidersHorizontal className="size-4" />
              </button>
            </div>

            {/* 极简音量条 */}
            <div className="mt-5 flex items-center gap-2.5">
              <button
                type="button"
                onClick={toggleMute}
                aria-label={volume > 0 ? "静音" : "恢复音量"}
                className="text-white/50 hover:text-white cursor-pointer"
              >
                {volume > 0 ? <Volume2 className="size-3.5" /> : <VolumeX className="size-3.5" />}
              </button>
              <div className="fs-range-wrap flex-1 flex items-center h-4">
                <input
                  type="range"
                  aria-label="全屏音量"
                  min={0}
                  max={1}
                  step={0.01}
                  value={volume}
                  onChange={(e) => setVolume(Number(e.target.value))}
                  style={{
                    background: `linear-gradient(to right, rgba(255,255,255,0.82) ${volume * 100}%, rgba(255,255,255,0.16) ${volume * 100}%)`,
                  }}
                  className="fs-range w-full h-[3px] rounded-full"
                />
              </div>
            </div>
          </div>
          )}

          {/* 右栏：带渐进景深模糊与元信息弱化的沉浸歌词舞台 */}
          {hasLyrics && (
            <div
              className={`relative min-h-0 ${
                inZen
                  ? "h-[82vh] max-h-[780px] fs-zen-lyrics"
                  : `h-[76vh] max-h-[700px] ${mobileTab === "cover" ? "hidden md:block" : "block"}`
              }`}
            >
              <div
                ref={viewportRef}
                role="region"
                aria-label="同步歌词"
                onWheel={markBrowsing}
                onTouchMove={markBrowsing}
                className="fs-lyric-scroll no-scrollbar px-3"
              >
                <div className="h-[30%]" />
                {introGap && (
                  <div className={`flex ${inZen ? "justify-center" : "justify-start"}`}>
                    <InterludeDots start={introGap.start} end={introGap.end} />
                  </div>
                )}
                {lyrics.map((line, i) => (
                  <div key={`${line.time}-${i}`}>
                    <LyricRow
                      line={line}
                      end={lyrics[i + 1]?.time}
                      active={lyricIdx === i}
                      distance={lyricIdx >= 0 ? Math.abs(i - lyricIdx) : i}
                      past={lyricIdx > i}
                      credit={i < 8 && isCreditLine(line.text)}
                      showTrans={lyricTrans}
                    />
                    {interludeGap && lyricIdx === i && (
                      <div className={`flex ${inZen ? "justify-center" : "justify-start"}`}>
                        <InterludeDots start={interludeGap.start} end={interludeGap.end} />
                      </div>
                    )}
                  </div>
                ))}
                <div className="h-[46%]" />
              </div>

              {browsing && (
                <button
                  type="button"
                  onClick={() => setBrowsing(false)}
                  className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/12 hover:bg-white/20 border border-white/15 backdrop-blur-xl text-xs text-white cursor-pointer transition-colors"
                >
                  <LocateFixed className="size-3.5" />回到当前行
                </button>
              )}
            </div>
          )}

          {!hasLyrics && lyricsLoading && <p className="sr-only">正在加载歌词</p>}
        </div>
      </div>

      {/* 纯净模式底部柔和声波与曲名微印 */}
      {inZen && (
        <div className="relative z-10 pb-5 px-8 flex flex-col items-center gap-1.5">
          <div className="w-full max-w-md opacity-75">
            <FluidWave playing={isPlaying} height={24} />
          </div>
          <p className="text-[11px] tracking-wide text-white/45">
            {currentSong.name} · {currentSong.artists?.map((a) => a.name).join(" / ")} · 按 Z 或 Esc 退出纯净模式
          </p>
        </div>
      )}
    </div>
  );
}
