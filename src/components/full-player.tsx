import { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  Copy,
  Disc3,
  ListMusic,
  Minus,
  PictureInPicture2,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import { usePlayerStore } from "@/lib/store";
import { songKey } from "@/lib/song-list";
import { coverImage, fallbackCover } from "@/lib/utils";
import {
  isTauri,
  setMiniMode,
  toggleDesktopLyrics,
  windowClose,
  windowIsMaximized,
  windowMinimize,
  windowStartDragging,
  windowToggleMax,
} from "@/lib/backend";
import { FluidWave } from "./fluid-wave";
import { ImmersiveBg } from "./immersive-bg";
import { ArtworkStage } from "./player/artwork-stage";
import { LyricCalibrationControl } from "./player/lyric-calibration-popover";
import { LyricsStage } from "./player/lyrics-stage";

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
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const duration = usePlayerStore((s) => s.duration);
  const lyrics = usePlayerStore((s) => s.lyrics);
  const lyricsLoading = usePlayerStore((s) => s.lyricsLoading);
  const lyricIdx = usePlayerStore((s) => s.currentLyricIndex);
  const lyricTrans = usePlayerStore((s) => s.lyricTrans);
  const showQueue = usePlayerStore((s) => s.showQueue);
  const setLyricTrans = usePlayerStore((s) => s.setLyricTrans);
  const setShowQueue = usePlayerStore((s) => s.setShowQueue);
  const setMiniStore = usePlayerStore((s) => s.setMiniMode);

  const [browsing, setBrowsing] = useState(false);
  const [mobileTab, setMobileTab] = useState<"cover" | "lyrics">("lyrics");
  const [moreMenu, setMoreMenu] = useState(false);
  const [volumeOpen, setVolumeOpen] = useState(false);
  const [calibOpen, setCalibOpen] = useState(false);
  const [zenMode, setZenMode] = useState(false);
  const [headerIdle, setHeaderIdle] = useState(false);
  const [maximized, setMaximized] = useState(false);
  const [vinylMode, setVinylMode] = useState(() => {
    try {
      return localStorage.getItem("flowsound_vinyl_mode") === "1";
    } catch {
      return false;
    }
  });

  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const desktop = isTauri();

  const toggleVinyl = () => {
    setVinylMode((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("flowsound_vinyl_mode", next ? "1" : "0");
      } catch { /* ignore */ }
      return next;
    });
  };

  const currentKey = currentSong ? songKey(currentSong) : "";
  useEffect(() => {
    setBrowsing(false);
    setMoreMenu(false);
    setVolumeOpen(false);
    setCalibOpen(false);
  }, [currentKey]);

  useEffect(() => {
    if (!open) {
      setZenMode(false);
      setCalibOpen(false);
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const inInput =
        el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
      if (e.key === "Escape") {
        if (calibOpen) setCalibOpen(false);
        else if (moreMenu) setMoreMenu(false);
        else if (volumeOpen) setVolumeOpen(false);
        else if (zenMode) setZenMode(false);
        else if (usePlayerStore.getState().showQueue) setShowQueue(false);
        else setOpen(false);
        return;
      }
      if (inInput || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key.toLowerCase() === "z") {
        if (usePlayerStore.getState().lyrics.length > 0) {
          e.preventDefault();
          setZenMode((v) => !v);
        }
      } else if (e.key.toLowerCase() === "v") {
        e.preventDefault();
        toggleVinyl();
      } else if (e.key === "[") {
        e.preventDefault();
        usePlayerStore.getState().adjustLyricOffset(-0.2);
      } else if (e.key === "]") {
        e.preventDefault();
        usePlayerStore.getState().adjustLyricOffset(0.2);
      } else if (e.key === "\\") {
        e.preventDefault();
        usePlayerStore.getState().resetLyricOffset();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, calibOpen, moreMenu, volumeOpen, zenMode, setOpen, setShowQueue]);

  // 播放中鼠标静止 3.2s 后顶栏柔和淡隐，移动鼠标或打开弹层立即唤醒
  useEffect(() => {
    if (!open || !isPlaying || calibOpen || moreMenu || volumeOpen) {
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
      idleTimer.current = setTimeout(() => setHeaderIdle(true), 3200);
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
  }, [open, isPlaying, calibOpen, moreMenu, volumeOpen]);

  useEffect(() => {
    if (!open || !desktop) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const sync = () => {
      void windowIsMaximized().then(setMaximized).catch(() => {});
    };
    sync();
    const onResize = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(sync, 120);
    };
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      if (timer) clearTimeout(timer);
    };
  }, [open, desktop]);

  if (!open || !currentSong) return null;

  const coverUrl =
    currentSong.platform === "local"
      ? currentSong.album?.picUrl ?? null
      : coverImage(currentSong, 640);
  const hasLyrics = lyrics.length > 0;
  const hasTrans = lyrics.some((l) => l.transText);
  const hasWordByWord = lyrics.some((l) => (l.syllables?.length ?? 0) > 0);
  const inZen = zenMode && hasLyrics;
  const metaDurSec = currentSong.duration > 0 ? currentSong.duration / 1000 : 0;
  const durationDiffSec =
    duration > 0 && metaDurSec > 0 ? Math.abs(duration - metaDurSec) : 0;

  return (
    <div className="fixed inset-0 z-[90] flex flex-col overflow-hidden bg-[#08090e] text-white select-none">
      {/* 动态封面取色极光流体底幕 + 柔和散景层 + 电影级阅读对比暗角 */}
      <ImmersiveBg coverUrl={coverUrl} playing={isPlaying} />
      {coverUrl && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden opacity-26 mix-blend-soft-light">
          <img
            src={coverUrl}
            onError={fallbackCover}
            alt=""
            className="fs-mesh-a absolute -inset-[22%] w-[144%] h-[144%] object-cover blur-[92px] saturate-[1.55]"
          />
        </div>
      )}
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_26%_46%,rgba(255,255,255,0.05),rgba(5,6,11,0.34)_64%,rgba(4,5,9,0.66)_100%)]" />

      {/* 极简沉浸顶栏 */}
      <header
        className={`relative z-20 h-14 shrink-0 flex items-center justify-between px-6 transition-opacity duration-500 hover:opacity-100 ${
          inZen && !calibOpen ? "opacity-0 hover:opacity-100" : headerIdle ? "opacity-28" : "opacity-100"
        }`}
        onMouseDown={(e) => {
          if (!desktop) return;
          if ((e.target as HTMLElement).closest("button, input, [role='dialog']")) return;
          if (e.buttons === 1) {
            if (e.detail === 2) void windowToggleMax();
            else void windowStartDragging();
          }
        }}
      >
        <button
          type="button"
          title="收起全屏"
          onClick={() => {
            setShowQueue(false);
            setMoreMenu(false);
            setVolumeOpen(false);
            setCalibOpen(false);
            setOpen(false);
          }}
          className="size-8.5 rounded-full grid place-items-center text-white/68 hover:text-white hover:bg-white/12 active:scale-95 transition-all duration-200 cursor-pointer"
        >
          <ChevronDown className="size-5" />
        </button>

        <div className="flex items-center gap-1.5 min-w-0">
          <div className="flex lg:hidden items-center bg-white/10 rounded-full p-0.5 text-xs backdrop-blur-md">
            <button
              type="button"
              onClick={() => setMobileTab("cover")}
              className={`px-3 py-1 rounded-full cursor-pointer transition-colors ${
                mobileTab === "cover" ? "bg-white/25 text-white font-medium" : "text-white/60"
              }`}
            >
              封面
            </button>
            <button
              type="button"
              onClick={() => setMobileTab("lyrics")}
              className={`px-3 py-1 rounded-full cursor-pointer transition-colors ${
                mobileTab === "lyrics" ? "bg-white/25 text-white font-medium" : "text-white/60"
              }`}
            >
              歌词
            </button>
          </div>
          <span className="hidden lg:inline-block text-[11px] font-medium tracking-[0.16em] uppercase text-white/42 truncate max-w-sm">
            {currentSong.album?.name || "IMMERSIVE STAGE"}
          </span>
        </div>

        <div className="flex items-center gap-1.5 relative shrink-0">
          {hasLyrics && (
            <LyricCalibrationControl
              open={calibOpen}
              onToggle={() => {
                setMoreMenu(false);
                setVolumeOpen(false);
                setCalibOpen((v) => !v);
              }}
              onClose={() => setCalibOpen(false)}
              hasWordByWord={hasWordByWord}
              durationDiffSec={durationDiffSec}
            />
          )}
          {!inZen && (
            <button
              type="button"
              onClick={toggleVinyl}
              title={vinylMode ? "切换经典封面 (V)" : "切换黑胶唱片模式 (V)"}
              aria-label={vinylMode ? "切换经典封面" : "切换黑胶唱片模式"}
              aria-pressed={vinylMode}
              className={`size-8.5 rounded-full grid place-items-center cursor-pointer transition-all duration-200 active:scale-95 ${
                vinylMode ? "bg-white/18 text-white ring-1 ring-white/14" : "text-white/62 hover:text-white hover:bg-white/12"
              }`}
            >
              <Disc3
                className={`size-4 ${vinylMode && isPlaying ? "animate-spin" : ""}`}
                style={{ animationDuration: "6s" }}
              />
            </button>
          )}
          {hasLyrics && (
            <button
              type="button"
              onClick={() => setZenMode((v) => !v)}
              title={inZen ? "退出纯净模式 (Z)" : "纯净歌词模式 (Z)"}
              aria-label={inZen ? "退出纯净模式" : "纯净歌词模式"}
              aria-pressed={inZen}
              className={`size-8.5 rounded-full grid place-items-center cursor-pointer transition-all duration-200 active:scale-95 ${
                inZen ? "bg-white/18 text-white ring-1 ring-white/14" : "text-white/62 hover:text-white hover:bg-white/12"
              }`}
            >
              <Sparkles className="size-4" />
            </button>
          )}
          {hasLyrics && hasTrans && (
            <button
              type="button"
              onClick={() => setLyricTrans(!lyricTrans)}
              title={lyricTrans ? "隐藏译文" : "显示译文"}
              className={`size-8.5 rounded-full grid place-items-center text-xs font-medium cursor-pointer transition-all duration-200 active:scale-95 ${
                lyricTrans ? "bg-white/18 text-white ring-1 ring-white/14" : "text-white/62 hover:text-white hover:bg-white/12"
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
            className={`size-8.5 rounded-full grid place-items-center text-xs font-medium cursor-pointer transition-all duration-200 active:scale-95 ${
              floatingLyricsOn ? "bg-white/18 text-white ring-1 ring-white/14" : "text-white/62 hover:text-white hover:bg-white/12"
            }`}
          >
            词
          </button>
          <button
            type="button"
            aria-label="播放队列"
            title="播放队列"
            onClick={() => setShowQueue(!showQueue)}
            className={`size-8.5 rounded-full grid place-items-center cursor-pointer transition-all duration-200 active:scale-95 ${
              showQueue ? "bg-white/18 text-white ring-1 ring-white/14" : "text-white/62 hover:text-white hover:bg-white/12"
            }`}
          >
            <ListMusic className="size-4" />
          </button>

          {desktop && (
            <div className="flex items-center gap-1 ml-1.5 pl-2 border-l border-white/12">
              <button
                type="button"
                title="迷你播放器"
                onClick={() => void setMiniMode(true).then(setMiniStore)}
                className="size-8.5 rounded-full grid place-items-center text-white/62 hover:text-white hover:bg-white/12 active:scale-95 transition-all duration-200 cursor-pointer"
              >
                <PictureInPicture2 className="size-3.5" />
              </button>
              <button
                type="button"
                title="最小化"
                onClick={() => void windowMinimize()}
                className="size-8.5 rounded-full grid place-items-center text-white/62 hover:text-white hover:bg-white/12 active:scale-95 transition-all duration-200 cursor-pointer"
              >
                <Minus className="size-3.5" />
              </button>
              <button
                type="button"
                title={maximized ? "还原" : "最大化"}
                onClick={() => void windowToggleMax().then(setMaximized)}
                className="size-8.5 rounded-full grid place-items-center text-white/62 hover:text-white hover:bg-white/12 active:scale-95 transition-all duration-200 cursor-pointer"
              >
                {maximized ? <Copy className="size-3" /> : <Square className="size-3" />}
              </button>
              <button
                type="button"
                title="关闭"
                onClick={() => void windowClose()}
                className="size-8.5 rounded-full grid place-items-center text-white/62 hover:text-white hover:bg-rose-500/90 active:scale-95 transition-all duration-200 cursor-pointer"
              >
                <X className="size-4" />
              </button>
            </div>
          )}
        </div>
      </header>

      {/* 双栏对称空间主舞台 */}
      <div className="relative z-10 flex-1 min-h-0 flex items-center justify-center px-6 lg:px-14 pb-6 overflow-hidden">
        <div
          className={`w-full h-full grid items-center min-w-0 ${
            inZen
              ? "max-w-[860px] grid-cols-1"
              : "max-w-[1160px] grid-cols-1 lg:grid-cols-[minmax(300px,364px)_minmax(400px,1fr)] gap-10 xl:gap-20"
          }`}
        >
          {!inZen && (
            <ArtworkStage
              currentSong={currentSong}
              coverUrl={coverUrl}
              vinylMode={vinylMode}
              onToggleVinyl={toggleVinyl}
              hasWordByWord={hasWordByWord}
              hiddenOnMobile={mobileTab === "lyrics"}
              moreMenu={moreMenu}
              setMoreMenu={setMoreMenu}
              volumeOpen={volumeOpen}
              setVolumeOpen={setVolumeOpen}
              onOpenEQ={onOpenEQ}
              onOpenComments={onOpenComments}
            />
          )}

          <LyricsStage
            open={open}
            lyrics={lyrics}
            lyricsLoading={lyricsLoading}
            lyricIdx={lyricIdx}
            lyricTrans={lyricTrans}
            inZen={inZen}
            hiddenOnMobile={!inZen && mobileTab === "cover"}
            browsing={browsing}
            setBrowsing={setBrowsing}
          />
        </div>
      </div>

      {/* 纯净禅意模式底部柔和声波与曲名微印 */}
      {inZen && (
        <div className="relative z-10 pb-5 px-8 flex flex-col items-center gap-1.5">
          <div className="w-full max-w-md opacity-75">
            <FluidWave playing={isPlaying} height={24} />
          </div>
          <p className="text-[11px] tracking-wide text-white/48">
            {currentSong.name} · {currentSong.artists?.map((a) => a.name).join(" / ")} · 按 Z 或 Esc 退出纯净模式
          </p>
        </div>
      )}
    </div>
  );
}
