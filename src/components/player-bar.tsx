import { useEffect, useRef, useState } from "react";
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Repeat,
  Repeat1,
  Shuffle,
  Heart,
  Volume2,
  VolumeX,
  ListMusic,
  SlidersHorizontal,
  Maximize2,
  Loader2,
  Music2,
  Timer,
  Gauge,
  MessageCircle,
  Download,
  CheckCircle2,
} from "lucide-react";
import { usePlayerStore } from "@/lib/store";
import { audioPlayer } from "@/lib/audio-player";
import { songKey } from "@/lib/song-list";
import { PLATFORMS } from "@/lib/platforms/types";
import { AUDIO_QUALITY, type AudioQuality } from "@/lib/constants";
import { coverImage, fallbackCover } from "@/lib/utils";
import { useSleepTimer } from "@/hooks/use-sleep-timer";
import type { MusicPlatform, PlayMode } from "@/lib/types";

function fmtTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

const MODE_ICON: Record<PlayMode, typeof Repeat> = {
  list: Repeat,
  single: Repeat1,
  shuffle: Shuffle,
};
const MODE_LABEL: Record<PlayMode, string> = {
  list: "列表循环",
  single: "单曲循环",
  shuffle: "随机播放",
};
const SPEEDS = [0.75, 1, 1.25, 1.5, 2];
const SLEEPS = [
  { label: "关闭定时", value: 0 },
  { label: "播完当前曲", value: -1 },
  { label: "15 分钟", value: 15 },
  { label: "30 分钟", value: 30 },
  { label: "60 分钟", value: 60 },
];

interface PlayerBarProps {
  onOpenEQ: () => void;
  onOpenComments: () => void;
  floatingLyricsOn: boolean;
  onToggleFloatingLyrics: () => void;
}

export function PlayerBar({
  onOpenEQ,
  onOpenComments,
  floatingLyricsOn,
  onToggleFloatingLyrics,
}: PlayerBarProps) {
  const currentSong = usePlayerStore((s) => s.currentSong);
  const audioSource = usePlayerStore((s) => s.audioSource);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const isLoading = usePlayerStore((s) => s.isLoading);
  const currentTime = usePlayerStore((s) => s.currentTime);
  const duration = usePlayerStore((s) => s.duration);
  const volume = usePlayerStore((s) => s.volume);
  const playMode = usePlayerStore((s) => s.playMode);
  const speed = usePlayerStore((s) => s.speed);
  const quality = usePlayerStore((s) => s.audioQuality);
  const queueLen = usePlayerStore((s) => s.queue.length);
  const showQueue = usePlayerStore((s) => s.showQueue);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const nextSong = usePlayerStore((s) => s.nextSong);
  const prevSong = usePlayerStore((s) => s.prevSong);
  const setVolume = usePlayerStore((s) => s.setVolume);
  const toggleMute = usePlayerStore((s) => s.toggleMute);
  const setPlayMode = usePlayerStore((s) => s.setPlayMode);
  const setSpeed = usePlayerStore((s) => s.setSpeed);
  const setAudioQuality = usePlayerStore((s) => s.setAudioQuality);
  const toggleFavorite = usePlayerStore((s) => s.toggleFavorite);
  const setShowQueue = usePlayerStore((s) => s.setShowQueue);
  const setShowFullPlayer = usePlayerStore((s) => s.setShowFullPlayer);
  const switchSource = usePlayerStore((s) => s.switchSource);
  const hasCustom = usePlayerStore((s) => !!s.sourcesConfig.customSourceUrl.trim());
  const fav = usePlayerStore((s) => (s.currentSong ? s.favoriteKeys.includes(songKey(s.currentSong)) : false));
  const isDownloaded = usePlayerStore((s) => (s.currentSong ? s.downloadedKeys.includes(songKey(s.currentSong)) : false));
  const isDownloading = usePlayerStore((s) => (s.currentSong ? s.downloadingKeys.includes(songKey(s.currentSong)) : false));
  const requestDownload = usePlayerStore((s) => s.requestDownload);

  const { minutes: sleepMinutes, remaining: sleepRemaining, choose: chooseSleep } = useSleepTimer();
  const [popover, setPopover] = useState<"source" | "quality" | "tools" | "volume" | null>(null);
  const [draggingTime, setDraggingTime] = useState<number | null>(null);
  const popRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!popover) return;
    const onDown = (e: PointerEvent) => {
      if (!popRef.current?.contains(e.target as Node)) setPopover(null);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [popover]);

  const cycleMode = () => {
    const order: PlayMode[] = ["list", "single", "shuffle"];
    setPlayMode(order[(order.indexOf(playMode) + 1) % order.length]);
  };

  const ModeIcon = MODE_ICON[playMode];
  const displayTime = draggingTime ?? currentTime;
  const pct = duration > 0 ? Math.min(100, (displayTime / duration) * 100) : 0;
  const activePlat = (audioSource?.platform || currentSong?.platform || "netease") as MusicPlatform;

  const sourceChoices: MusicPlatform[] = hasCustom
    ? ["netease", "qq", "kugou", "bilibili", "custom"]
    : ["netease", "qq", "kugou", "bilibili"];

  return (
    <footer
      ref={popRef}
      role="region"
      aria-label="播放控制"
      className="h-[80px] shrink-0 border-t border-[var(--border-subtle)] shadow-[0_-1px_0_var(--border-subtle)] bg-[var(--bar-bg)] backdrop-blur-xl px-4 grid grid-cols-[minmax(120px,1fr)_minmax(210px,1.5fr)_minmax(120px,1fr)] md:grid-cols-[minmax(180px,1fr)_minmax(300px,1.5fr)_minmax(180px,1fr)] items-center gap-3 md:gap-4 select-none relative z-40"
    >
      {/* 左区：封面 + 歌名/红心 + 歌手/音源切换 */}
      <div className="flex items-center gap-3 min-w-0">
        {currentSong ? (
          <>
            <button
              type="button"
              aria-label="展开全屏播放器"
              onClick={() => setShowFullPlayer(true)}
              className="relative group size-12.5 rounded-xl overflow-hidden bg-[var(--bg-elevated)] shrink-0 cursor-pointer shadow-[0_6px_18px_rgba(0,0,0,0.22)] ring-1 ring-[var(--border-subtle)] transition-transform duration-200 hover:scale-[1.03] active:scale-[0.98]"
            >
              {currentSong.album?.picUrl ? (
                <img
                  src={currentSong.platform === "local" ? currentSong.album.picUrl : coverImage(currentSong, 120)}
                  onError={fallbackCover}
                  alt=""
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full grid place-items-center text-[var(--text-muted)]">
                  <Music2 className="size-5 opacity-50" />
                </div>
              )}
              <div className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 grid place-items-center transition-opacity">
                <Maximize2 className="size-4 text-white" />
              </div>
            </button>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <button
                  type="button"
                  onClick={() => setShowFullPlayer(true)}
                  title={currentSong.name}
                  className="text-[13.5px] font-semibold text-[var(--text-primary)] truncate hover:underline cursor-pointer"
                >
                  {currentSong.name}
                </button>
                <button
                  type="button"
                  aria-label={fav ? "取消收藏" : "收藏"}
                  onClick={() => toggleFavorite(currentSong)}
                  className={`size-6.5 rounded-md grid place-items-center shrink-0 cursor-pointer transition-colors hover:bg-[var(--bg-hover)] ${
                    fav ? "text-[var(--accent)]" : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <Heart className={`size-3.5 ${fav ? "fill-current" : ""}`} />
                </button>
                {currentSong.platform !== "local" && (
                  <>
                    <button
                      type="button"
                      disabled={isDownloading}
                      title={isDownloaded ? "已离线下载（断网可播）" : "下载到本地离线听"}
                      aria-label={isDownloaded ? "已下载" : "下载歌曲"}
                      onClick={() => requestDownload(currentSong)}
                      className={`size-6.5 rounded-md grid place-items-center shrink-0 cursor-pointer transition-colors hover:bg-[var(--bg-hover)] ${
                        isDownloaded ? "text-emerald-400" : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {isDownloading ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : isDownloaded ? (
                        <CheckCircle2 className="size-3.5" />
                      ) : (
                        <Download className="size-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      title="查看乐评"
                      aria-label="查看乐评"
                      onClick={onOpenComments}
                      className="size-6.5 rounded-md grid place-items-center shrink-0 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
                    >
                      <MessageCircle className="size-3.5" />
                    </button>
                  </>
                )}
              </div>

              <div className="flex items-center gap-1.5 mt-0.5 relative">
                {currentSong.platform !== "local" ? (
                  <button
                    type="button"
                    onClick={() => setPopover(popover === "source" ? null : "source")}
                    className="shrink-0 text-[10px] leading-none px-1.5 py-0.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer transition-colors"
                    title="点击切换音源"
                  >
                    {PLATFORMS[activePlat]?.short ?? activePlat}
                  </button>
                ) : (
                  <span className="shrink-0 text-[10px] leading-none px-1.5 py-0.5 rounded-md bg-[var(--accent-soft)] text-[var(--accent)]">
                    {currentSong.format || "本地"}
                  </span>
                )}
                <span className="text-xs text-[var(--text-secondary)] truncate">
                  {currentSong.artists?.map((a) => a.name).join(" / ") || "未知歌手"}
                </span>

                {popover === "source" && (
                  <div className="absolute bottom-full left-0 mb-2.5 w-36 rounded-2xl border border-[var(--border-strong)] bg-[var(--modal-bg)] backdrop-blur-xl shadow-[var(--shadow-elevated)] p-1.5 z-50">
                    <p className="px-2.5 py-1 text-[10px] text-[var(--text-muted)]">切换播放音源</p>
                    {sourceChoices.map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => {
                          setPopover(null);
                          void switchSource(p);
                        }}
                        className={`w-full text-left px-2.5 py-1.5 rounded-xl text-xs cursor-pointer transition-colors ${
                          activePlat === p ? "bg-[var(--accent-soft)] text-[var(--accent)] font-medium" : "hover:bg-[var(--bg-hover)]"
                        }`}
                      >
                        {PLATFORMS[p].name}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </>
        ) : (
          <div className="flex items-center gap-3 text-[var(--text-muted)]">
            <div className="size-12.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] grid place-items-center shrink-0">
              <Music2 className="size-4 opacity-50" />
            </div>
            <div className="text-xs">
              <p className="text-[var(--text-secondary)] font-medium">未在播放</p>
              <p className="opacity-70 mt-0.5">挑一首歌开始聆听</p>
            </div>
          </div>
        )}
      </div>

      {/* 中区：完全对称的 5 键播控 + 极简细进度条 */}
      <div className="flex flex-col items-center gap-1.5 w-full max-w-xl mx-auto">
        <div className="flex items-center justify-center gap-3.5">
          <button
            type="button"
            title={MODE_LABEL[playMode]}
            onClick={cycleMode}
            className={`size-8 rounded-lg grid place-items-center cursor-pointer transition-colors ${
              playMode === "list"
                ? "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                : "text-[var(--accent)] bg-[var(--accent-soft)]"
            }`}
          >
            <ModeIcon className="size-4" />
          </button>
          <button
            type="button"
            aria-label="上一首"
            disabled={!currentSong}
            onClick={prevSong}
            className="size-8 rounded-full grid place-items-center text-[var(--text-primary)] hover:bg-[var(--bg-hover)] active:scale-95 disabled:opacity-30 cursor-pointer transition-all"
          >
            <SkipBack className="size-4 fill-current" />
          </button>
          <button
            type="button"
            aria-label={isLoading ? "取消加载" : isPlaying ? "暂停" : "播放"}
            disabled={!currentSong && !isLoading}
            onClick={togglePlay}
            className="size-9.5 rounded-full grid place-items-center bg-[var(--text-primary)] text-[var(--bg-base)] hover:opacity-92 hover:scale-[1.04] active:scale-95 disabled:opacity-30 disabled:hover:scale-100 cursor-pointer transition-all duration-150 shadow-[0_4px_14px_rgba(0,0,0,0.22)]"
          >
            {isLoading ? (
              <Loader2 className="size-4 animate-spin" />
            ) : isPlaying ? (
              <Pause className="size-4 fill-current" />
            ) : (
              <Play className="size-4 fill-current ml-0.5" />
            )}
          </button>
          <button
            type="button"
            aria-label="下一首"
            disabled={!currentSong}
            onClick={() => nextSong(false)}
            className="size-8 rounded-full grid place-items-center text-[var(--text-primary)] hover:bg-[var(--bg-hover)] active:scale-95 disabled:opacity-30 cursor-pointer transition-all"
          >
            <SkipForward className="size-4 fill-current" />
          </button>
          <button
            type="button"
            title="全屏沉浸歌词"
            disabled={!currentSong}
            onClick={() => setShowFullPlayer(true)}
            className="size-8 rounded-lg grid place-items-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-30 cursor-pointer transition-colors"
          >
            <Maximize2 className="size-3.5" />
          </button>
        </div>

        {/* 进度条 */}
        <div className="fs-range-wrap w-full flex items-center gap-2.5">
          <span className="text-[11px] tabular-nums text-[var(--text-muted)] w-9 text-right">
            {fmtTime(displayTime)}
          </span>
          <div className="relative flex-1 h-4 flex items-center">
            <input
              type="range"
              aria-label="播放进度"
              min={0}
              max={duration || 1}
              step={0.1}
              value={displayTime}
              disabled={!currentSong}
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
                background: `linear-gradient(to right, var(--accent) ${pct}%, var(--border-strong) ${pct}%)`,
              }}
              className="fs-range w-full h-1 rounded-full"
            />
          </div>
          <span className="text-[11px] tabular-nums text-[var(--text-muted)] w-9">
            {fmtTime(duration)}
          </span>
        </div>
      </div>

      {/* 右区：音质 · 均衡器 · 工具 · 队列 · 音量 */}
      <div className="flex items-center justify-end gap-1 relative">
        <div className="relative">
          <button
            type="button"
            onClick={() => setPopover(popover === "quality" ? null : "quality")}
            className="h-8 px-2 rounded-lg text-[11px] font-medium tabular-nums text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
            title="音质偏好"
          >
            {currentSong?.platform === "local"
              ? (currentSong.format || "无损")
              : AUDIO_QUALITY[quality].short}
          </button>
          {popover === "quality" && (
            <div className="absolute bottom-full right-0 mb-2.5 w-36 rounded-2xl border border-[var(--border-strong)] bg-[var(--modal-bg)] backdrop-blur-xl shadow-[var(--shadow-elevated)] p-1.5 z-50">
              {(Object.entries(AUDIO_QUALITY) as [AudioQuality, (typeof AUDIO_QUALITY)[AudioQuality]][]).map(([k, v]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => {
                    setAudioQuality(k);
                    setPopover(null);
                  }}
                  className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-xl text-xs cursor-pointer transition-colors ${
                    quality === k ? "bg-[var(--accent-soft)] text-[var(--accent)] font-medium" : "hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  <span>{v.label}</span>
                  <span className="text-[10px] opacity-70">{v.short}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <button
          type="button"
          title={floatingLyricsOn ? "关闭悬浮歌词窗" : "开启悬浮歌词窗"}
          aria-pressed={floatingLyricsOn}
          onClick={onToggleFloatingLyrics}
          className={`h-8 px-2.5 rounded-lg border text-[11px] font-semibold inline-flex items-center justify-center gap-1 cursor-pointer transition-all ${
            floatingLyricsOn
              ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)] shadow-sm"
              : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)]"
          }`}
        >
          词
        </button>

        <button
          type="button"
          title="均衡器"
          onClick={onOpenEQ}
          className="size-8 rounded-lg grid place-items-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
        >
          <SlidersHorizontal className="size-4" />
        </button>

        {/* 倍速与睡眠定时收纳 */}
        <div className="relative">
          <button
            type="button"
            title="倍速与定时"
            aria-label="倍速与定时"
            onClick={() => setPopover(popover === "tools" ? null : "tools")}
            className={`relative rounded-lg cursor-pointer transition-colors ${
              sleepMinutes !== 0 ? "h-8 px-2 inline-flex items-center justify-center gap-1" : "size-8 grid place-items-center"
            } ${
              speed !== 1 || sleepMinutes !== 0
                ? "text-[var(--accent)] bg-[var(--accent-soft)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            }`}
          >
            {sleepMinutes !== 0 ? <Timer className="size-3.5 shrink-0" /> : <Gauge className="size-4" />}
            {sleepMinutes !== 0 && (
              <span className="text-[10px] font-semibold tabular-nums leading-none">
                {sleepMinutes === -1 ? "尾曲" : `${Math.max(1, Math.ceil(sleepRemaining / 60000))}m`}
              </span>
            )}
          </button>
          {popover === "tools" && (
            <div className="absolute bottom-full right-0 mb-2.5 w-60 rounded-2xl border border-[var(--border-strong)] bg-[var(--modal-bg)] backdrop-blur-xl shadow-[var(--shadow-elevated)] p-1.5 z-50">
              <div className="p-2 space-y-3">
                <div>
                  <p className="text-[11px] text-[var(--text-muted)] mb-1.5">播放倍速</p>
                  <div className="grid grid-cols-5 gap-1">
                    {SPEEDS.map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setSpeed(s)}
                        className={`py-1 rounded-lg text-[11px] cursor-pointer transition-colors ${
                          speed === s ? "bg-[var(--accent)] text-[var(--accent-fg)] font-medium" : "bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)]"
                        }`}
                      >
                        {s}x
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <div className="flex items-center justify-between text-[11px] mb-1.5">
                    <span className="text-[var(--text-muted)]">睡眠定时</span>
                    {sleepMinutes !== 0 && (
                      <span className="text-[var(--accent)] font-medium tabular-nums">
                        {sleepMinutes === -1
                          ? "播完当前曲后停止"
                          : `剩余 ${fmtTime(Math.ceil(sleepRemaining / 1000))}`}
                      </span>
                    )}
                  </div>
                  <div className="space-y-0.5">
                    {SLEEPS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => { chooseSleep(opt.value); setPopover(null); }}
                        className={`w-full text-left px-2.5 py-1.5 rounded-xl text-xs cursor-pointer transition-colors ${
                          sleepMinutes === opt.value
                            ? "bg-[var(--accent-soft)] text-[var(--accent)] font-medium"
                            : "hover:bg-[var(--bg-hover)]"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          title="播放队列"
          aria-expanded={showQueue}
          onClick={() => setShowQueue(!showQueue)}
          className={`relative size-8 rounded-lg grid place-items-center cursor-pointer transition-colors ${
            showQueue ? "text-[var(--accent)] bg-[var(--accent-soft)]" : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          }`}
        >
          <ListMusic className="size-4" />
          {queueLen > 1 && (
            <span className="absolute -top-0.5 -right-0.5 text-[9px] leading-none px-1 py-0.5 rounded-full bg-[var(--accent)] text-[var(--accent-fg)] font-medium tabular-nums shadow-xs">
              {queueLen > 99 ? "99+" : queueLen}
            </span>
          )}
        </button>

        {/* 窄屏音量弹层 */}
        <div className="relative flex lg:hidden">
          <button
            type="button"
            title="调节音量"
            aria-label="调节音量"
            aria-expanded={popover === "volume"}
            onClick={() => setPopover(popover === "volume" ? null : "volume")}
            className={`size-8 rounded-lg grid place-items-center cursor-pointer transition-colors ${
              popover === "volume"
                ? "text-[var(--accent)] bg-[var(--accent-soft)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            }`}
          >
            {volume > 0 ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />}
          </button>
          {popover === "volume" && (
            <div className="absolute bottom-full right-0 mb-2.5 w-48 rounded-2xl border border-[var(--border-strong)] bg-[var(--modal-bg)] backdrop-blur-xl shadow-[var(--shadow-elevated)] p-1.5 z-50">
              <div className="px-2 py-1.5 flex items-center gap-2">
                <button
                  type="button"
                  title={volume > 0 ? "静音" : "恢复音量"}
                  aria-label={volume > 0 ? "静音" : "恢复音量"}
                  onClick={toggleMute}
                  className="size-7 rounded-lg grid place-items-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer shrink-0 transition-colors"
                >
                  {volume > 0 ? <Volume2 className="size-3.5" /> : <VolumeX className="size-3.5" />}
                </button>
                <div className="fs-range-wrap flex-1 flex items-center">
                  <input
                    type="range"
                    aria-label="音量"
                    min={0}
                    max={1}
                    step={0.01}
                    value={volume}
                    onChange={(e) => setVolume(Number(e.target.value))}
                    style={{
                      background: `linear-gradient(to right, var(--text-primary) ${volume * 100}%, var(--border-strong) ${volume * 100}%)`,
                    }}
                    className="fs-range w-full h-1 rounded-full"
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        {/* 音量 */}
        <div className="hidden lg:flex items-center gap-1.5 pl-0.5">
          <button
            type="button"
            title={volume > 0 ? "静音" : "恢复音量"}
            onClick={toggleMute}
            className="size-8 rounded-lg grid place-items-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
          >
            {volume > 0 ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />}
          </button>
          <div className="fs-range-wrap w-20 flex items-center">
            <input
              type="range"
              aria-label="音量"
              min={0}
              max={1}
              step={0.01}
              value={volume}
              onChange={(e) => setVolume(Number(e.target.value))}
              style={{
                background: `linear-gradient(to right, var(--text-primary) ${volume * 100}%, var(--border-strong) ${volume * 100}%)`,
              }}
              className="fs-range w-full h-1 rounded-full"
            />
          </div>
        </div>
      </div>
    </footer>
  );
}
