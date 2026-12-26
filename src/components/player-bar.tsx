import { useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Download,
  Gauge,
  Heart,
  ListMusic,
  Loader2,
  Maximize2,
  MessageCircle,
  Music2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Timer,
  Volume2,
  VolumeX,
} from "lucide-react";
import { usePlayerStore } from "@/lib/store";
import { audioPlayer } from "@/lib/audio-player";
import { songKey } from "@/lib/song-list";
import { PLATFORMS } from "@/lib/platforms/types";
import { AUDIO_QUALITY } from "@/lib/constants";
import { coverImage, fallbackCover } from "@/lib/utils";
import { isMetaLyricLine } from "@/lib/parse-lrc";
import { useSleepTimer } from "@/hooks/use-sleep-timer";
import type { MusicPlatform, PlayMode } from "@/lib/types";
import {
  NarrowVolumePopover,
  QualitySwitchPopover,
  SourceSwitchPopover,
  SpeedAndSleepPopover,
} from "./player/player-bar-popovers";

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
  const lyrics = usePlayerStore((s) => s.lyrics);
  const lyricIdx = usePlayerStore((s) => s.currentLyricIndex);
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
  const navigate = usePlayerStore((s) => s.navigate);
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
  const rawLyricText = lyricIdx >= 0 ? lyrics[lyricIdx]?.text?.trim() ?? "" : "";
  const activeLyricText = rawLyricText && !isMetaLyricLine(rawLyricText) ? rawLyricText : "";

  const sourceChoices: MusicPlatform[] = hasCustom
    ? ["netease", "migu", "kugou", "kuwo", "qq", "bilibili", "custom"]
    : ["netease", "migu", "kugou", "kuwo", "qq", "bilibili"];

  return (
    <footer
      ref={popRef}
      role="region"
      aria-label="播放控制"
      className="h-[80px] shrink-0 border-t md:border border-[var(--border-subtle)] md:rounded-2xl shadow-[var(--shadow-deck)] bg-[var(--bar-bg)] backdrop-blur-2xl px-4 grid grid-cols-[minmax(120px,1fr)_minmax(210px,1.5fr)_minmax(120px,1fr)] md:grid-cols-[minmax(190px,1.05fr)_minmax(300px,1.45fr)_minmax(190px,1.05fr)] items-center gap-3 md:gap-4 select-none relative z-40"
    >
      {/* 左区：封面 + 歌名/操作 + 歌手/实时单行同步歌词预览 */}
      <div className="flex items-center gap-3 min-w-0">
        {currentSong ? (
          <>
            <div className="relative shrink-0">
              {currentSong.album?.picUrl && isPlaying && (
                <img
                  src={currentSong.platform === "local" ? currentSong.album.picUrl : coverImage(currentSong, 160)}
                  onError={fallbackCover}
                  alt=""
                  aria-hidden="true"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  className="pointer-events-none absolute -inset-1 w-14 h-14 object-cover rounded-2xl blur-md opacity-45 saturate-150"
                />
              )}
              <button
                type="button"
                aria-label="展开全屏播放器"
                onClick={() => setShowFullPlayer(true)}
                className="relative group size-12.5 rounded-xl overflow-hidden bg-[var(--bg-elevated)] shrink-0 cursor-pointer shadow-[0_6px_18px_rgba(0,0,0,0.22)] ring-1 ring-[var(--border-subtle)] transition-transform duration-200 hover:scale-[1.03] active:scale-[0.98]"
              >
                {currentSong.album?.picUrl ? (
                  <img
                    src={currentSong.platform === "local" ? currentSong.album.picUrl : coverImage(currentSong, 160)}
                    onError={fallbackCover}
                    alt=""
                    decoding="async"
                    referrerPolicy="no-referrer"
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
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <button
                  type="button"
                  onClick={() => setShowFullPlayer(true)}
                  title={currentSong.name}
                  className="text-[13.5px] font-semibold text-[var(--text-primary)] truncate hover:text-[var(--accent)] transition-colors cursor-pointer"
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

              <div className="flex items-center gap-1.5 mt-0.5 relative min-w-0">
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
                <span className="text-xs text-[var(--text-secondary)] truncate shrink-0 max-w-[44%]">
                  {currentSong.artists?.length
                    ? currentSong.artists.map((a, idx) => (
                        <span key={`${a.id}-${a.name}-${idx}`}>
                          {idx > 0 && " / "}
                          <span
                            title={`查看歌手：${a.name}`}
                            onClick={() => {
                              if (a.name.trim()) {
                                navigate("artist", {
                                  artist: {
                                    id: !currentSong.platform || currentSong.platform === "netease" ? a.id : 0,
                                    name: a.name.trim(),
                                    picUrl: a.picUrl,
                                  },
                                });
                              }
                            }}
                            className="hover:text-[var(--text-primary)] hover:underline underline-offset-2 cursor-pointer transition-colors"
                          >
                            {a.name}
                          </span>
                        </span>
                      ))
                    : "未知歌手"}
                </span>
                {activeLyricText ? (
                  <button
                    key={lyricIdx}
                    type="button"
                    onClick={() => setShowFullPlayer(true)}
                    title="点击展开沉浸歌词"
                    className="fs-deck-lyric hidden xl:inline-block min-w-0 flex-1 text-left text-xs text-[var(--accent)]/90 hover:text-[var(--accent)] font-medium truncate cursor-pointer"
                  >
                    · {activeLyricText}
                  </button>
                ) : currentSong.album?.name && currentSong.album.name !== currentSong.name ? (
                  <span
                    title={`查看专辑：${currentSong.album.name}`}
                    onClick={() => {
                      if (currentSong.album.name.trim()) {
                        navigate("album", {
                          album: {
                            id: !currentSong.platform || currentSong.platform === "netease" ? currentSong.album.id : 0,
                            name: currentSong.album.name.trim(),
                            artist: currentSong.artists?.[0]?.name?.trim() || "",
                            picUrl: currentSong.album.picUrl,
                          },
                        });
                      }
                    }}
                    className="hidden xl:inline-block min-w-0 flex-1 text-xs text-[var(--text-muted)] hover:text-[var(--text-secondary)] truncate cursor-pointer transition-colors"
                  >
                    · {currentSong.album.name}
                  </span>
                ) : null}

                {popover === "source" && (
                  <SourceSwitchPopover
                    choices={sourceChoices}
                    activePlat={activePlat}
                    onSelect={(p) => {
                      setPopover(null);
                      void switchSource(p);
                    }}
                  />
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

      {/* 中区：对称 5 键播控 + 进度条 */}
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

      {/* 右区：音质 · 悬浮词 · 均衡器 · 倍速定时 · 队列 · 音量 */}
      <div className="flex items-center justify-end gap-1 relative">
        <div className="relative">
          <button
            type="button"
            onClick={() => setPopover(popover === "quality" ? null : "quality")}
            className="h-8 px-2 rounded-lg text-[11px] font-medium tabular-nums text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
            title="音质偏好"
          >
            {currentSong?.platform === "local"
              ? currentSong.format || "无损"
              : AUDIO_QUALITY[quality].short}
          </button>
          {popover === "quality" && (
            <QualitySwitchPopover
              quality={quality}
              onSelect={(k) => {
                setAudioQuality(k);
                setPopover(null);
              }}
            />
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

        <div className="relative">
          <button
            type="button"
            title="倍速与定时"
            aria-label="倍速与定时"
            onClick={() => setPopover(popover === "tools" ? null : "tools")}
            className={`relative rounded-lg cursor-pointer transition-colors ${
              sleepMinutes !== 0
                ? "h-8 px-2 inline-flex items-center justify-center gap-1"
                : "size-8 grid place-items-center"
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
            <SpeedAndSleepPopover
              speed={speed}
              onSelectSpeed={setSpeed}
              sleepMinutes={sleepMinutes}
              sleepRemaining={sleepRemaining}
              onSelectSleep={(val) => {
                chooseSleep(val);
                setPopover(null);
              }}
            />
          )}
        </div>

        <button
          type="button"
          title="播放队列"
          aria-expanded={showQueue}
          onClick={() => setShowQueue(!showQueue)}
          className={`relative size-8 rounded-lg grid place-items-center cursor-pointer transition-colors ${
            showQueue
              ? "text-[var(--accent)] bg-[var(--accent-soft)]"
              : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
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
        <div
          className="relative flex lg:hidden"
          onWheel={(e) => {
            e.preventDefault();
            setVolume(volume + (e.deltaY < 0 ? 0.05 : -0.05));
          }}
        >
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
            <NarrowVolumePopover
              volume={volume}
              onToggleMute={toggleMute}
              onChangeVolume={setVolume}
            />
          )}
        </div>

        {/* 桌面宽屏直出音量条 */}
        <div
          className="hidden lg:flex items-center gap-1.5 pl-0.5"
          onWheel={(e) => {
            e.preventDefault();
            setVolume(volume + (e.deltaY < 0 ? 0.05 : -0.05));
          }}
        >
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
