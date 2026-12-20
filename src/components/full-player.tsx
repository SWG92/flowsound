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
} from "lucide-react";
import { usePlayerStore } from "@/lib/store";
import { audioPlayer } from "@/lib/audio-player";
import { songKey } from "@/lib/song-list";
import { PLATFORMS } from "@/lib/platforms/types";
import { useCoverPalette } from "@/lib/dominant-color";
import { coverImage, fallbackCover } from "@/lib/utils";
import {
  isTauri,
  setMiniMode,
  windowClose,
  windowMinimize,
  windowStartDragging,
  windowToggleMax,
} from "@/lib/backend";
import type { LyricLine, MusicPlatform, PlayMode } from "@/lib/types";
import { CommentsModal } from "./comments-modal";

function fmt(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  return `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;
}

const MODE_ICON: Record<PlayMode, typeof Repeat> = {
  list: Repeat,
  single: Repeat1,
  shuffle: Shuffle,
};

function KaraokeLine({ line, end }: { line: LyricLine; end?: number }) {
  const root = useRef<HTMLSpanElement>(null);
  const parts = line.syllables ?? Array.from(line.text, (text) => ({ text }));

  useEffect(() => {
    const nodes = root.current?.children;
    if (!nodes?.length) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      for (let i = 0; i < nodes.length; i++) nodes[i].classList.add("lit");
      return;
    }
    const until = Math.min(end ?? Infinity, line.time + Math.min(9, Math.max(2, nodes.length * 0.36)));
    const step = Math.max(0.1, (until - line.time) / nodes.length);
    let frame = 0;
    let prevIdx = -1;

    const draw = () => {
      const st = usePlayerStore.getState();
      const time = st.isPlaying && audioPlayer.isPlaying() ? audioPlayer.getCurrentTime() : st.currentTime;
      const words = line.syllables;
      let idx = words ? 0 : Math.max(0, Math.min(nodes.length, 1 + Math.floor((time - line.time) / step)));
      if (words) while (idx < words.length && words[idx].time <= time) idx++;
      if (idx !== prevIdx) {
        for (let i = 0; i < nodes.length; i++) nodes[i].classList.toggle("lit", i < idx);
        prevIdx = idx;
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
    return () => { unsub(); cancelAnimationFrame(frame); };
  }, [line, end]);

  return (
    <span ref={root} className="fs-karaoke">
      {parts.map((p, i) => <i key={i}>{p.text}</i>)}
    </span>
  );
}

const LyricRow = memo(function LyricRow({
  line,
  end,
  active,
  past,
  showTrans,
}: {
  line: LyricLine;
  end?: number;
  active: boolean;
  past: boolean;
  showTrans: boolean;
}) {
  return (
    <button
      type="button"
      className="fs-lyric-line"
      aria-current={active ? "true" : undefined}
      data-past={past ? "true" : undefined}
      onClick={() => audioPlayer.seek(line.time)}
    >
      {active ? <KaraokeLine line={line} end={end} /> : line.text}
      {showTrans && line.transText && <span className="fs-lyric-trans">{line.transText}</span>}
    </button>
  );
});

interface FullPlayerProps {
  onOpenEQ: () => void;
}

export function FullPlayer({ onOpenEQ }: FullPlayerProps) {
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
  const [showComments, setShowComments] = useState(false);
  const [sourceMenu, setSourceMenu] = useState(false);

  const viewportRef = useRef<HTMLDivElement>(null);
  const browseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const coverUrl = currentSong
    ? (currentSong.platform === "local" ? currentSong.album?.picUrl : coverImage(currentSong, 640))
    : null;
  const palette = useCoverPalette(open ? coverUrl : null);

  // Esc 分层关闭
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (showComments) setShowComments(false);
      else if (usePlayerStore.getState().showQueue) setShowQueue(false);
      else setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, showComments, setOpen, setShowQueue]);

  // 歌词自动跟随：当前行固定在视口上三分之一（34%）位置，避免全部挤在下半屏
  useEffect(() => {
    const box = viewportRef.current;
    if (!open || !box || browsing) return;
    const target = box.querySelector<HTMLElement>('[aria-current="true"]') ?? box.querySelector<HTMLElement>(".fs-lyric-line");
    if (!target) return;
    const desiredTop = Math.max(0, target.offsetTop - box.clientHeight * 0.34);
    box.scrollTo({ top: desiredTop, behavior: lyricIdx >= 0 ? "smooth" : "instant" });
  }, [open, lyricIdx, lyrics, lyricTrans, browsing]);

  useEffect(() => () => { if (browseTimer.current) clearTimeout(browseTimer.current); }, []);

  if (!open || !currentSong) return null;

  const markBrowsing = () => {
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
  const sourceChoices: MusicPlatform[] = hasCustom ? ["netease", "qq", "kugou", "custom"] : ["netease", "qq", "kugou"];
  const desktop = isTauri();

  return (
    <div
      className="fixed inset-0 z-[90] flex flex-col overflow-hidden text-white select-none"
      style={{
        background: `linear-gradient(135deg, ${palette.primary} 0%, ${palette.secondary} 100%)`,
      }}
    >
      {/* 深邃通透氛围光斑（纯色梯度叠加，绝不发灰发脏） */}
      <div
        className="fs-orb-a pointer-events-none absolute -top-1/4 -left-1/4 w-[70vw] h-[70vw] rounded-full blur-[120px] opacity-80"
        style={{ background: `radial-gradient(circle, ${palette.glow} 0%, transparent 70%)` }}
      />
      <div
        className="fs-orb-b pointer-events-none absolute -bottom-1/3 -right-1/4 w-[65vw] h-[65vw] rounded-full blur-[130px] opacity-65"
        style={{ background: `radial-gradient(circle, ${palette.glow} 0%, transparent 72%)` }}
      />
      <div className="pointer-events-none absolute inset-0 bg-black/28" />

      {/* 顶部栏（中段原生拖拽 + 右侧清晰控件） */}
      <header
        className="relative z-20 h-14 shrink-0 flex items-center justify-between px-5"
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
          className="size-9 rounded-full grid place-items-center text-white/75 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
        >
          <ChevronDown className="size-5" />
        </button>

        {/* 中部：宽屏显示专辑名，窄屏提供 封面/歌词 切换 */}
        <div className="flex items-center gap-1.5">
          {hasLyrics && (
            <div className="flex md:hidden items-center bg-white/10 rounded-full p-0.5 text-xs">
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
          <span className="hidden md:inline-block text-xs tracking-wide text-white/55 truncate max-w-sm">
            {currentSong.album?.name || "正在播放"}
          </span>
        </div>

        <div className="flex items-center gap-1">
          {hasLyrics && hasTrans && (
            <button
              type="button"
              onClick={() => setLyricTrans(!lyricTrans)}
              title={lyricTrans ? "隐藏译文" : "显示译文"}
              className={`h-8 px-2.5 rounded-full text-xs font-medium cursor-pointer transition-colors ${
                lyricTrans ? "bg-white/20 text-white" : "text-white/55 hover:text-white hover:bg-white/10"
              }`}
            >
              译
            </button>
          )}
          <button
            type="button"
            aria-label="播放队列"
            title="播放队列"
            onClick={() => setShowQueue(!showQueue)}
            className={`size-9 rounded-full grid place-items-center cursor-pointer transition-colors ${
              showQueue ? "bg-white/20 text-white" : "text-white/75 hover:text-white hover:bg-white/10"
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

      {/* 主舞台：Apple Music 式左右黄金双栏，所有控件与封面左右边缘严格对齐 */}
      <div className="relative z-10 flex-1 min-h-0 flex items-center justify-center px-6 md:px-12 pb-6">
        <div
          className={`w-full max-w-[1120px] h-full grid items-center ${
            hasLyrics
              ? "grid-cols-1 md:grid-cols-[minmax(280px,380px)_minmax(340px,1fr)] gap-8 lg:gap-16"
              : "grid-cols-1 place-items-center"
          }`}
        >
          {/* 左栏（无歌词时居中）：完整的自洽播控台 */}
          <div
            className={`w-full max-w-[380px] mx-auto flex flex-col ${
              hasLyrics && mobileTab === "lyrics" ? "hidden md:flex" : "flex"
            }`}
          >
            {/* 专辑封面：播放饱满、暂停微缩 */}
            <div
              className={`w-full aspect-square rounded-2xl overflow-hidden bg-white/5 shadow-[0_28px_70px_rgba(0,0,0,0.55)] ring-1 ring-white/12 transition-transform duration-500 ease-out ${
                isPlaying ? "scale-100" : "scale-[0.94]"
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

            {/* 歌名 + 歌手 + 收藏/评论：与封面齐宽 */}
            <div className="mt-6 flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <h2 className="text-xl font-bold tracking-tight text-white truncate">
                  {currentSong.name}
                </h2>
                <div className="flex items-center gap-2 mt-1 relative">
                  {currentSong.platform !== "local" ? (
                    <button
                      type="button"
                      onClick={() => setSourceMenu((v) => !v)}
                      className="shrink-0 text-[10px] leading-none px-1.5 py-1 rounded bg-white/12 hover:bg-white/20 text-white/85 cursor-pointer transition-colors"
                    >
                      {PLATFORMS[activePlat]?.short ?? activePlat}
                    </button>
                  ) : (
                    <span className="shrink-0 text-[10px] leading-none px-1.5 py-1 rounded bg-white/15 text-white/90">
                      {currentSong.format || "本地"}
                    </span>
                  )}
                  <span className="text-sm text-white/65 truncate">
                    {currentSong.artists?.map((a) => a.name).join(" / ")}
                  </span>

                  {sourceMenu && (
                    <>
                      <div className="fixed inset-0 z-30" onClick={() => setSourceMenu(false)} />
                      <div className="absolute left-0 bottom-full mb-2 w-32 rounded-xl border border-white/15 bg-[#181820]/95 backdrop-blur-xl shadow-2xl p-1 z-40">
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

              <div className="flex items-center gap-1 shrink-0 pt-0.5">
                <button
                  type="button"
                  title={fav ? "取消收藏" : "收藏"}
                  onClick={() => toggleFavorite(currentSong)}
                  className={`size-9 rounded-full grid place-items-center cursor-pointer transition-colors ${
                    fav ? "text-rose-400 bg-white/10" : "text-white/65 hover:text-white hover:bg-white/10"
                  }`}
                >
                  <Heart className={`size-4.5 ${fav ? "fill-current" : ""}`} />
                </button>
                {currentSong.platform !== "local" && (
                  <button
                    type="button"
                    title="评论"
                    onClick={() => setShowComments(true)}
                    className="size-9 rounded-full grid place-items-center text-white/65 hover:text-white hover:bg-white/10 cursor-pointer transition-colors"
                  >
                    <MessageCircle className="size-4.5" />
                  </button>
                )}
              </div>
            </div>

            {/* 齐宽进度条 */}
            <div className="mt-5">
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
                  style={{
                    background: `linear-gradient(to right, rgba(255,255,255,0.92) ${pct}%, rgba(255,255,255,0.2) ${pct}%)`,
                  }}
                  className="fs-range w-full h-1 rounded-full"
                />
              </div>
              <div className="flex justify-between text-[11px] tabular-nums text-white/50 mt-1">
                <span>{fmt(displayTime)}</span>
                <span>{fmt(duration)}</span>
              </div>
            </div>

            {/* 严格对称的 5 键播控行：模式 | 上一首 · 播放 · 下一首 | 均衡器 */}
            <div className="mt-4 flex items-center justify-between">
              <button
                type="button"
                title="切换播放模式"
                onClick={cycleMode}
                className={`size-10 rounded-full grid place-items-center cursor-pointer transition-colors ${
                  playMode === "list" ? "text-white/60 hover:text-white hover:bg-white/10" : "text-white bg-white/15"
                }`}
              >
                <ModeIcon className="size-4.5" />
              </button>

              <div className="flex items-center gap-6">
                <button
                  type="button"
                  aria-label="上一首"
                  onClick={prevSong}
                  className="size-11 rounded-full grid place-items-center text-white/90 hover:text-white hover:bg-white/10 active:scale-95 cursor-pointer transition-all"
                >
                  <SkipBack className="size-6 fill-current" />
                </button>
                <button
                  type="button"
                  aria-label={isPlaying ? "暂停" : "播放"}
                  onClick={togglePlay}
                  className="size-14 rounded-full grid place-items-center bg-white text-[#101014] hover:scale-105 active:scale-95 shadow-xl cursor-pointer transition-all"
                >
                  {isLoading ? (
                    <Loader2 className="size-6 animate-spin" />
                  ) : isPlaying ? (
                    <Pause className="size-6 fill-current" />
                  ) : (
                    <Play className="size-6 fill-current ml-0.5" />
                  )}
                </button>
                <button
                  type="button"
                  aria-label="下一首"
                  onClick={() => nextSong(false)}
                  className="size-11 rounded-full grid place-items-center text-white/90 hover:text-white hover:bg-white/10 active:scale-95 cursor-pointer transition-all"
                >
                  <SkipForward className="size-6 fill-current" />
                </button>
              </div>

              <button
                type="button"
                title="均衡器"
                onClick={onOpenEQ}
                className="size-10 rounded-full grid place-items-center text-white/60 hover:text-white hover:bg-white/10 cursor-pointer transition-colors"
              >
                <SlidersHorizontal className="size-4.5" />
              </button>
            </div>

            {/* 齐宽极简音量条 */}
            <div className="mt-5 flex items-center gap-2.5">
              <button
                type="button"
                onClick={toggleMute}
                aria-label={volume > 0 ? "静音" : "恢复音量"}
                className="text-white/55 hover:text-white cursor-pointer"
              >
                {volume > 0 ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />}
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
                    background: `linear-gradient(to right, rgba(255,255,255,0.85) ${volume * 100}%, rgba(255,255,255,0.18) ${volume * 100}%)`,
                  }}
                  className="fs-range w-full h-1 rounded-full"
                />
              </div>
            </div>
          </div>

          {/* 右栏：通高大字号沉浸歌词（锚定上三分之一，干净通透） */}
          {hasLyrics && (
            <div
              className={`relative h-[74vh] max-h-[680px] min-h-0 ${
                mobileTab === "cover" ? "hidden md:block" : "block"
              }`}
            >
              <div
                ref={viewportRef}
                role="region"
                aria-label="同步歌词"
                onWheel={markBrowsing}
                onTouchMove={markBrowsing}
                className="fs-lyric-scroll no-scrollbar px-2"
              >
                <div className="h-[26%]" />
                {lyrics.map((line, i) => (
                  <LyricRow
                    key={`${line.time}-${i}`}
                    line={line}
                    end={lyrics[i + 1]?.time}
                    active={lyricIdx === i}
                    past={lyricIdx > i}
                    showTrans={lyricTrans}
                  />
                ))}
                <div className="h-[46%]" />
              </div>

              {browsing && (
                <button
                  type="button"
                  onClick={() => setBrowsing(false)}
                  className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-black/55 hover:bg-black/75 border border-white/15 backdrop-blur-xl text-xs text-white cursor-pointer transition-colors"
                >
                  <LocateFixed className="size-3.5" />回到当前行
                </button>
              )}
            </div>
          )}

          {!hasLyrics && lyricsLoading && (
            <p className="sr-only">正在加载歌词</p>
          )}
        </div>
      </div>

      {showComments && (
        <CommentsModal song={currentSong} onClose={() => setShowComments(false)} />
      )}
    </div>
  );
}
