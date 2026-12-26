import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  ChevronDown,
  Copy,
  ListMusic,
  Minus,
  Square,
  X,
} from "lucide-react";
import { usePlayerStore } from "@/lib/store";
import { songKey } from "@/lib/song-list";
import { coverImage, fallbackCover } from "@/lib/utils";
import {
  isTauri,
  windowClose,
  windowIsMaximized,
  windowMinimize,
  windowStartDragging,
  windowToggleMax,
} from "@/lib/backend";
import { ImmersiveBg } from "./immersive-bg";
import { ArtworkStage } from "./player/artwork-stage";
import { LyricCalibrationDialog } from "./player/lyric-calibration-popover";
import { LyricPickerModal } from "./player/lyric-picker-modal";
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

  const [browsing, setBrowsing] = useState(false);
  const [mobileTab, setMobileTab] = useState<"cover" | "lyrics">("lyrics");
  const [moreMenu, setMoreMenu] = useState(false);
  const [volumeOpen, setVolumeOpen] = useState(false);
  const [calibOpen, setCalibOpen] = useState(false);
  const [lyricPickerOpen, setLyricPickerOpen] = useState(false);
  const [zenMode, setZenMode] = useState(false);
  const [uiIdle, setUiIdle] = useState(false);
  const [glowRgb, setGlowRgb] = useState<[number, number, number]>([255, 198, 212]);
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
    setLyricPickerOpen(false);
  }, [currentKey]);

  useEffect(() => {
    if (!open) {
      setZenMode(false);
      setCalibOpen(false);
      setLyricPickerOpen(false);
      setUiIdle(false);
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const inInput =
        el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
      if (e.key === "Escape") {
        if (lyricPickerOpen) setLyricPickerOpen(false);
        else if (calibOpen) setCalibOpen(false);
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
  }, [open, lyricPickerOpen, calibOpen, moreMenu, volumeOpen, zenMode, setOpen, setShowQueue]);

  // 播放中鼠标静止 2.4s 后自动隐去全部周边控件，仅留封面与发光歌词沉浸悬浮
  useEffect(() => {
    if (!open || !isPlaying || lyricPickerOpen || calibOpen || moreMenu || volumeOpen || showQueue) {
      setUiIdle(false);
      if (idleTimer.current) {
        clearTimeout(idleTimer.current);
        idleTimer.current = null;
      }
      return;
    }
    const wake = () => {
      setUiIdle(false);
      if (idleTimer.current) clearTimeout(idleTimer.current);
      idleTimer.current = setTimeout(() => setUiIdle(true), 2400);
    };
    wake();
    window.addEventListener("pointermove", wake, { passive: true });
    window.addEventListener("pointerdown", wake, { passive: true });
    window.addEventListener("keydown", wake);
    return () => {
      window.removeEventListener("pointermove", wake);
      window.removeEventListener("pointerdown", wake);
      window.removeEventListener("keydown", wake);
      if (idleTimer.current) {
        clearTimeout(idleTimer.current);
        idleTimer.current = null;
      }
    };
  }, [open, isPlaying, lyricPickerOpen, calibOpen, moreMenu, volumeOpen, showQueue]);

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
      : coverImage(currentSong, 540);
  const hasLyrics = lyrics.length > 0;
  const hasTrans = lyrics.some((l) => l.transText);
  const hasWordByWord = lyrics.some((l) => (l.syllables?.length ?? 0) > 0);
  const inZen = zenMode && hasLyrics;
  const metaDurSec = currentSong.duration > 0 ? currentSong.duration / 1000 : 0;
  const durationDiffSec =
    duration > 0 && metaDurSec > 0 ? Math.abs(duration - metaDurSec) : 0;

  return (
    <div
      style={{ "--fs-glow": `${glowRgb[0]}, ${glowRgb[1]}, ${glowRgb[2]}` } as CSSProperties}
      className="fixed inset-0 z-[90] flex flex-col overflow-hidden bg-[#05060b] text-white select-none"
    >
      {/* 动态封面取色五层极光流体底幕 + 双向散景 + 电影暗角与防断层胶片微颗粒 */}
      <ImmersiveBg coverUrl={coverUrl} playing={isPlaying} onGlowChange={setGlowRgb} />
      {coverUrl && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <img
            src={coverUrl}
            onError={fallbackCover}
            alt=""
            decoding="async"
            referrerPolicy="no-referrer"
            className="fs-mesh-a absolute -inset-[26%] w-[152%] h-[152%] object-cover opacity-22 mix-blend-screen blur-[110px] saturate-[1.85] contrast-[1.12]"
          />
          <img
            src={coverUrl}
            onError={fallbackCover}
            alt=""
            decoding="async"
            referrerPolicy="no-referrer"
            className="fs-mesh-b absolute -inset-[24%] w-[148%] h-[148%] object-cover opacity-14 mix-blend-soft-light blur-[130px] saturate-[1.7]"
          />
        </div>
      )}
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_24%_48%,rgba(0,0,0,0.05)_0%,rgba(5,6,12,0.44)_58%,rgba(3,4,8,0.84)_100%)]" />
      <div aria-hidden="true" className="fs-film-grain pointer-events-none absolute inset-0" />

      {/* 无边框极简呼吸顶栏：仅保留「收起」与「纯净模式 / 队列」，静止时 100% 隐去 */}
      <header
        className={`relative z-20 h-13 shrink-0 flex items-center justify-between px-6 transition-opacity duration-500 hover:opacity-100 ${
          uiIdle || inZen ? "opacity-0" : "opacity-100"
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
          title="收起全屏 (Esc)"
          aria-label="收起全屏"
          onClick={() => {
            setShowQueue(false);
            setMoreMenu(false);
            setVolumeOpen(false);
            setCalibOpen(false);
            setOpen(false);
          }}
          className="size-8.5 rounded-full grid place-items-center text-white/52 hover:text-white hover:bg-white/10 active:scale-95 transition-all duration-200 cursor-pointer"
        >
          <ChevronDown className="size-5" />
        </button>

        {/* 仅窄屏显示封面/歌词切换，桌面端彻底留白无冗余标题 */}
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

        <div className="flex items-center gap-1 relative shrink-0">
          {inZen && (
            <button
              type="button"
              onClick={() => setZenMode(false)}
              title="退出纯净模式 (Z / Esc)"
              aria-label="退出纯净模式"
              aria-pressed={true}
              className="h-8.5 px-3 rounded-full bg-white/16 text-white text-xs font-medium hover:bg-white/24 cursor-pointer transition-all duration-200 active:scale-95"
            >
              退出纯净模式
            </button>
          )}
          <button
            type="button"
            aria-label="播放队列"
            title="播放队列"
            onClick={() => setShowQueue(!showQueue)}
            className={`size-8.5 rounded-full grid place-items-center cursor-pointer transition-all duration-200 active:scale-95 ${
              showQueue
                ? "bg-white/16 text-white"
                : "text-white/48 hover:text-white hover:bg-white/10"
            }`}
          >
            <ListMusic className="size-4" />
          </button>

          {desktop && (
            <div className="flex items-center gap-0.5 ml-2">
              <button
                type="button"
                title="最小化"
                onClick={() => void windowMinimize()}
                className="size-8 rounded-full grid place-items-center text-white/38 hover:text-white hover:bg-white/10 active:scale-95 transition-all duration-200 cursor-pointer"
              >
                <Minus className="size-3.5" />
              </button>
              <button
                type="button"
                title={maximized ? "还原" : "最大化"}
                onClick={() => void windowToggleMax().then(setMaximized)}
                className="size-8 rounded-full grid place-items-center text-white/38 hover:text-white hover:bg-white/10 active:scale-95 transition-all duration-200 cursor-pointer"
              >
                {maximized ? <Copy className="size-3" /> : <Square className="size-3" />}
              </button>
              <button
                type="button"
                title="关闭"
                onClick={() => void windowClose()}
                className="size-8 rounded-full grid place-items-center text-white/38 hover:text-white hover:bg-rose-500/85 active:scale-95 transition-all duration-200 cursor-pointer"
              >
                <X className="size-3.5" />
              </button>
            </div>
          )}
        </div>
      </header>

      {/* 双栏对称空间主舞台 */}
      <div className="relative z-10 flex-1 min-h-0 flex items-center justify-center px-6 lg:px-16 pb-6 overflow-hidden">
        <div
          className={`w-full h-full grid items-center min-w-0 ${
            inZen
              ? "max-w-[880px] grid-cols-1"
              : "max-w-[1260px] grid-cols-1 lg:grid-cols-[minmax(300px,372px)_minmax(440px,1fr)] xl:grid-cols-[minmax(340px,404px)_minmax(500px,1fr)] gap-12 xl:gap-24"
          }`}
        >
          {!inZen && (
            <ArtworkStage
              currentSong={currentSong}
              coverUrl={coverUrl}
              vinylMode={vinylMode}
              onToggleVinyl={toggleVinyl}
              hasLyrics={hasLyrics}
              hasTrans={hasTrans}
              lyricTrans={lyricTrans}
              onToggleTrans={() => setLyricTrans(!lyricTrans)}
              hasWordByWord={hasWordByWord}
              durationDiffSec={durationDiffSec}
              uiIdle={uiIdle}
              hiddenOnMobile={mobileTab === "lyrics"}
              moreMenu={moreMenu}
              setMoreMenu={setMoreMenu}
              volumeOpen={volumeOpen}
              setVolumeOpen={setVolumeOpen}
              onOpenCalibration={() => setCalibOpen(true)}
              onOpenLyricPicker={() => setLyricPickerOpen(true)}
              onOpenEQ={onOpenEQ}
              onOpenComments={onOpenComments}
              floatingLyricsOn={floatingLyricsOn}
              onToggleFloatingLyrics={onToggleFloatingLyrics}
            />
          )}

          <LyricsStage
            open={open}
            lyrics={lyrics}
            lyricsLoading={lyricsLoading}
            lyricIdx={lyricIdx}
            lyricTrans={lyricTrans}
            inZen={inZen}
            uiIdle={uiIdle}
            hiddenOnMobile={!inZen && mobileTab === "cover"}
            browsing={browsing}
            setBrowsing={setBrowsing}
          />
        </div>
      </div>

      {/* 纯净模式仅在唤醒鼠标时浮现一行极淡曲名微印，静止时全画面零干扰 */}
      {inZen && (
        <div
          className={`pointer-events-none relative z-10 pb-5 px-8 text-center transition-opacity duration-500 ${
            uiIdle ? "opacity-0" : "opacity-100"
          }`}
        >
          <p className="text-[11.5px] tracking-wider text-white/36">
            {currentSong.name} · {currentSong.artists?.map((a) => a.name).join(" / ")}
          </p>
        </div>
      )}

      <LyricCalibrationDialog
        open={calibOpen}
        onClose={() => setCalibOpen(false)}
        hasWordByWord={hasWordByWord}
        durationDiffSec={durationDiffSec}
      />
      <LyricPickerModal
        open={lyricPickerOpen}
        song={currentSong}
        actualDurationSec={duration}
        onClose={() => setLyricPickerOpen(false)}
      />
    </div>
  );
}
