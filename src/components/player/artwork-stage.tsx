import { useState } from "react";
import {
  Check,
  CheckCircle2,
  Download,
  Heart,
  Loader2,
  MessageCircle,
  MoreHorizontal,
  Music2,
  Pause,
  Play,
  Radio,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Volume2,
  VolumeX,
} from "lucide-react";
import { usePlayerStore } from "@/lib/store";
import { audioPlayer } from "@/lib/audio-player";
import { songKey } from "@/lib/song-list";
import { PLATFORMS } from "@/lib/platforms/types";
import { AUDIO_QUALITY } from "@/lib/constants";
import { fallbackCover } from "@/lib/utils";
import type { MusicPlatform, PlayMode, Song } from "@/lib/types";
import { FluidWave } from "../fluid-wave";

function fmt(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  return `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;
}

const MODE_ICON: Record<PlayMode, typeof Repeat> = {
  list: Repeat,
  single: Repeat1,
  shuffle: Shuffle,
};

interface ArtworkStageProps {
  currentSong: Song;
  coverUrl: string | null;
  vinylMode: boolean;
  onToggleVinyl: () => void;
  hasWordByWord: boolean;
  hiddenOnMobile: boolean;
  moreMenu: boolean;
  setMoreMenu: React.Dispatch<React.SetStateAction<boolean>>;
  volumeOpen: boolean;
  setVolumeOpen: React.Dispatch<React.SetStateAction<boolean>>;
  onOpenEQ: () => void;
  onOpenComments?: () => void;
}

export function ArtworkStage({
  currentSong,
  coverUrl,
  vinylMode,
  onToggleVinyl,
  hasWordByWord,
  hiddenOnMobile,
  moreMenu,
  setMoreMenu,
  volumeOpen,
  setVolumeOpen,
  onOpenEQ,
  onOpenComments,
}: ArtworkStageProps) {
  const audioSource = usePlayerStore((s) => s.audioSource);
  const switchingSource = usePlayerStore((s) => s.switchingSource);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const isLoading = usePlayerStore((s) => s.isLoading);
  const currentTime = usePlayerStore((s) => s.currentTime);
  const duration = usePlayerStore((s) => s.duration);
  const volume = usePlayerStore((s) => s.volume);
  const playMode = usePlayerStore((s) => s.playMode);
  const audioQuality = usePlayerStore((s) => s.audioQuality);
  const hasCustom = usePlayerStore((s) => !!s.sourcesConfig.customSourceUrl.trim());
  const fav = usePlayerStore((s) => s.favoriteKeys.includes(songKey(currentSong)));
  const isDownloaded = usePlayerStore((s) => s.downloadedKeys.includes(songKey(currentSong)));
  const isDownloading = usePlayerStore((s) => s.downloadingKeys.includes(songKey(currentSong)));

  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const nextSong = usePlayerStore((s) => s.nextSong);
  const prevSong = usePlayerStore((s) => s.prevSong);
  const setPlayMode = usePlayerStore((s) => s.setPlayMode);
  const setVolume = usePlayerStore((s) => s.setVolume);
  const toggleMute = usePlayerStore((s) => s.toggleMute);
  const toggleFavorite = usePlayerStore((s) => s.toggleFavorite);
  const switchSource = usePlayerStore((s) => s.switchSource);
  const requestDownload = usePlayerStore((s) => s.requestDownload);
  const navigate = usePlayerStore((s) => s.navigate);
  const setShowFullPlayer = usePlayerStore((s) => s.setShowFullPlayer);

  const [draggingTime, setDraggingTime] = useState<number | null>(null);

  const cycleMode = () => {
    const order: PlayMode[] = ["list", "single", "shuffle"];
    setPlayMode(order[(order.indexOf(playMode) + 1) % order.length]);
  };

  const ModeIcon = MODE_ICON[playMode];
  const displayTime = draggingTime ?? currentTime;
  const pct = duration > 0 ? Math.min(100, (displayTime / duration) * 100) : 0;
  const activePlat = (audioSource?.platform || currentSong.platform || "netease") as MusicPlatform;
  const sourceChoices: MusicPlatform[] = hasCustom
    ? ["netease", "qq", "kugou", "bilibili", "custom"]
    : ["netease", "qq", "kugou", "bilibili"];
  const qualityBadge =
    currentSong.platform === "local"
      ? currentSong.format || "无损"
      : AUDIO_QUALITY[audioQuality]?.short || "320K";

  return (
    <div
      className={`w-full max-w-[364px] mx-auto flex flex-col min-w-0 ${
        hiddenOnMobile ? "hidden lg:flex" : "flex"
      }`}
    >
      {/* 封面 / 高定黑胶舞台 */}
      <div className="relative">
        {coverUrl && (
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute -inset-6 rounded-[40px] overflow-hidden blur-[48px] saturate-[1.6] transition-all duration-700 ease-[var(--ease-smooth)] ${
              isPlaying ? "opacity-55 scale-102" : "opacity-24 scale-92"
            }`}
          >
            <img src={coverUrl} alt="" className="w-full h-full object-cover scale-115" />
          </div>
        )}

        {vinylMode ? (
          <button
            type="button"
            onClick={onToggleVinyl}
            title="点击切换经典封面 (V)"
            className="relative w-full aspect-square grid place-items-center cursor-pointer group"
          >
            <svg
              viewBox="0 0 120 140"
              aria-hidden="true"
              className={`pointer-events-none absolute -top-3 right-2 z-20 w-[30%] drop-shadow-[0_10px_20px_rgba(0,0,0,0.72)] origin-[78%_14%] transition-transform duration-700 ease-[var(--ease-smooth)] ${
                isPlaying ? "rotate-[6deg]" : "-rotate-[22deg]"
              }`}
            >
              <circle cx="94" cy="20" r="14" fill="#252630" stroke="rgba(255,255,255,0.34)" strokeWidth="2" />
              <circle cx="94" cy="20" r="6" fill="#dcdce4" />
              <path d="M92 26 L76 86 L46 116" fill="none" stroke="#ececf2" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" />
              <rect x="35" y="109" width="18" height="10" rx="3" transform="rotate(-44 44 114)" fill="#f8f8fb" />
            </svg>

            <div className="relative w-[94%] aspect-square rounded-full p-2 bg-white/[0.045] ring-1 ring-white/14 shadow-[0_36px_92px_rgba(0,0,0,0.74)] transition-transform duration-500 ease-[var(--ease-smooth)] group-hover:scale-[1.015]">
              <div
                className="fs-vinyl-disc relative w-full h-full rounded-full grid place-items-center ring-1 ring-white/16"
                style={{ animationPlayState: isPlaying ? "running" : "paused" }}
              >
                <div className="w-[62%] aspect-square rounded-full overflow-hidden ring-[5px] ring-[#0f1016] shadow-[0_0_0_1px_rgba(255,255,255,0.16),inset_0_2px_10px_rgba(0,0,0,0.5)] bg-[#0c0d14]">
                  {coverUrl ? (
                    <img src={coverUrl} onError={fallbackCover} alt={currentSong.name} className="w-full h-full object-cover" />
                  ) : (
                    <div className="w-full h-full grid place-items-center text-white/30">
                      <Music2 className="size-14" />
                    </div>
                  )}
                </div>
                <span className="pointer-events-none absolute size-3.5 rounded-full bg-[#121218] ring-2 ring-white/30 shadow-inner" />
              </div>
            </div>
          </button>
        ) : (
          <div
            onDoubleClick={onToggleVinyl}
            title="双击切换黑胶唱片模式 (V)"
            className={`relative w-full aspect-square rounded-[26px] overflow-hidden bg-[#0a0b11] shadow-[0_40px_96px_rgba(0,0,0,0.72),0_12px_32px_rgba(0,0,0,0.45)] ring-1 ring-white/16 transition-all duration-700 ease-[var(--ease-smooth)] cursor-pointer ${
              isPlaying ? "scale-100 opacity-100" : "scale-[0.935] opacity-90"
            }`}
          >
            {coverUrl ? (
              <img src={coverUrl} onError={fallbackCover} alt={currentSong.name} className="w-full h-full object-cover" />
            ) : (
              <div className="w-full h-full grid place-items-center text-white/30">
                <Music2 className="size-16" />
              </div>
            )}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 rounded-[26px] ring-1 ring-inset ring-white/16 bg-gradient-to-br from-white/[0.11] via-transparent to-black/[0.18]"
            />
          </div>
        )}
      </div>

      {/* 曲目元数据 + 品质徽章 + 收藏/更多 */}
      <div className="mt-7 flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-[22px] font-bold tracking-tight text-white truncate leading-snug">
            {currentSong.name}
          </h2>
          <p className="text-[14px] text-white/65 truncate mt-1">
            {currentSong.artists?.map((a, idx) => (
              <span key={`${a.id}-${a.name}-${idx}`}>
                {idx > 0 && " / "}
                <span
                  title={`查看歌手：${a.name}`}
                  onClick={() => {
                    if (!a.name.trim()) return;
                    setShowFullPlayer(false);
                    navigate("artist", {
                      artist: {
                        id: !currentSong.platform || currentSong.platform === "netease" ? a.id : 0,
                        name: a.name.trim(),
                        picUrl: a.picUrl,
                      },
                    });
                  }}
                  className="hover:text-white hover:underline underline-offset-3 cursor-pointer transition-colors"
                >
                  {a.name}
                </span>
              </span>
            ))}
            {currentSong.album?.name && (
              <>
                <span className="mx-1.5 text-white/35">·</span>
                <span
                  title={`查看专辑：${currentSong.album.name}`}
                  onClick={() => {
                    if (!currentSong.album.name.trim()) return;
                    setShowFullPlayer(false);
                    navigate("album", {
                      album: {
                        id: !currentSong.platform || currentSong.platform === "netease" ? currentSong.album.id : 0,
                        name: currentSong.album.name.trim(),
                        artist: currentSong.artists?.[0]?.name?.trim() || "",
                        picUrl: currentSong.album.picUrl,
                      },
                    });
                  }}
                  className="hover:text-white hover:underline underline-offset-3 cursor-pointer transition-colors"
                >
                  {currentSong.album.name}
                </span>
              </>
            )}
          </p>
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setVolumeOpen(false);
                setMoreMenu((v) => !v);
              }}
              title="点击在菜单中切换播放音源"
              className="inline-flex items-center gap-1 text-[10.5px] font-medium px-2 py-0.5 rounded-full bg-white/10 hover:bg-white/18 border border-white/12 text-white/80 cursor-pointer transition-colors"
            >
              {switchingSource ? (
                <Loader2 className="size-2.5 animate-spin" />
              ) : (
                <Radio className="size-2.5 opacity-80" />
              )}
              <span>
                {PLATFORMS[activePlat]?.short ?? activePlat} · {qualityBadge}
              </span>
            </button>
            {hasWordByWord && (
              <span className="inline-flex items-center gap-1 text-[10.5px] font-medium px-2 py-0.5 rounded-full bg-white/10 border border-white/12 text-white/80">
                <Sparkles className="size-2.5 text-amber-200" />
                逐字歌词
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0 relative pt-0.5">
          <button
            type="button"
            title={fav ? "取消收藏" : "收藏"}
            onClick={() => toggleFavorite(currentSong)}
            className={`size-9.5 rounded-full grid place-items-center cursor-pointer transition-all active:scale-92 ${
              fav ? "text-rose-400 bg-white/14 ring-1 ring-white/12" : "text-white/62 hover:text-white hover:bg-white/12"
            }`}
          >
            <Heart className={`size-[18px] ${fav ? "fill-current" : ""}`} />
          </button>
          <button
            type="button"
            title="更多操作"
            aria-label="更多操作"
            aria-expanded={moreMenu}
            onClick={() => {
              setVolumeOpen(false);
              setMoreMenu((v) => !v);
            }}
            className={`size-9.5 rounded-full grid place-items-center cursor-pointer transition-colors ${
              moreMenu ? "bg-white/18 text-white ring-1 ring-white/14" : "text-white/62 hover:text-white hover:bg-white/12"
            }`}
          >
            <MoreHorizontal className="size-[18px]" />
          </button>

          {moreMenu && (
            <>
              <div className="fixed inset-0 z-30" onClick={() => setMoreMenu(false)} />
              <div className="absolute right-0 bottom-full mb-2.5 w-50 rounded-2xl border border-white/15 bg-[#131520]/94 backdrop-blur-2xl shadow-[0_24px_60px_rgba(0,0,0,0.68)] p-1.5 z-40 text-[13px]">
                {currentSong.platform !== "local" && (
                  <>
                    <div className="px-2.5 pt-1.5 pb-1 text-[11px] text-white/45 flex items-center gap-1.5">
                      <Radio className="size-3" />
                      <span>切换音源 · 当前 {PLATFORMS[activePlat]?.short ?? activePlat}</span>
                    </div>
                    {sourceChoices.map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => {
                          setMoreMenu(false);
                          void switchSource(p);
                        }}
                        className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-xl text-xs cursor-pointer transition-colors ${
                          activePlat === p ? "bg-white/16 text-white font-medium" : "text-white/75 hover:bg-white/10"
                        }`}
                      >
                        <span>{PLATFORMS[p].name}</span>
                        {activePlat === p && <Check className="size-3.5 text-white/90" />}
                      </button>
                    ))}
                    <div className="my-1 border-t border-white/10" />
                  </>
                )}

                {currentSong.platform !== "local" && (
                  <button
                    type="button"
                    disabled={isDownloading}
                    onClick={() => {
                      setMoreMenu(false);
                      requestDownload(currentSong);
                    }}
                    className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs text-white/85 hover:bg-white/10 disabled:opacity-50 cursor-pointer transition-colors"
                  >
                    {isDownloading ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : isDownloaded ? (
                      <CheckCircle2 className="size-3.5 text-emerald-400" />
                    ) : (
                      <Download className="size-3.5" />
                    )}
                    <span>{isDownloaded ? "已离线下载" : isDownloading ? "正在下载…" : "离线下载"}</span>
                  </button>
                )}

                {currentSong.platform !== "local" && onOpenComments && (
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenu(false);
                      onOpenComments();
                    }}
                    className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs text-white/85 hover:bg-white/10 cursor-pointer transition-colors"
                  >
                    <MessageCircle className="size-3.5" />
                    <span>听友乐评</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setMoreMenu(false);
                    onOpenEQ();
                  }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs text-white/85 hover:bg-white/10 cursor-pointer transition-colors"
                >
                  <SlidersHorizontal className="size-3.5" />
                  <span>十段均衡器</span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {/* 声波呼吸微脉动 + 细腻流光进度条 */}
      <div className="mt-5">
        <div className="h-5 opacity-60 mb-1 pointer-events-none">
          <FluidWave playing={isPlaying} height={20} />
        </div>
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
              background: `linear-gradient(to right, rgba(255,255,255,0.95) ${pct}%, rgba(255,255,255,0.18) ${pct}%)`,
            }}
            className="fs-range w-full h-[4px] rounded-full"
          />
        </div>
        <div className="flex justify-between text-[11px] font-medium tabular-nums text-white/48 mt-1">
          <span>{fmt(displayTime)}</span>
          <span>{fmt(duration)}</span>
        </div>
      </div>

      {/* 对称质感播控行 */}
      <div className="mt-4 flex items-center justify-between">
        <button
          type="button"
          title="切换播放模式"
          onClick={cycleMode}
          className={`size-9.5 rounded-full grid place-items-center cursor-pointer transition-colors ${
            playMode === "list" ? "text-white/55 hover:text-white hover:bg-white/10" : "text-white bg-white/16 ring-1 ring-white/12"
          }`}
        >
          <ModeIcon className="size-4" />
        </button>

        <div className="flex items-center gap-6">
          <button
            type="button"
            aria-label="上一首"
            onClick={prevSong}
            className="size-10.5 rounded-full grid place-items-center text-white/85 hover:text-white hover:bg-white/12 active:scale-94 cursor-pointer transition-all"
          >
            <SkipBack className="size-5 fill-current" />
          </button>
          <button
            type="button"
            aria-label={isPlaying ? "暂停" : "播放"}
            onClick={togglePlay}
            className="size-[56px] rounded-full grid place-items-center bg-white text-[#0f1016] hover:scale-106 active:scale-95 shadow-[0_10px_32px_rgba(255,255,255,0.22),0_8px_24px_rgba(0,0,0,0.4)] cursor-pointer transition-all duration-200"
          >
            {isLoading ? (
              <Loader2 className="size-5 animate-spin" />
            ) : isPlaying ? (
              <Pause className="size-5.5 fill-current" />
            ) : (
              <Play className="size-5.5 fill-current ml-0.5" />
            )}
          </button>
          <button
            type="button"
            aria-label="下一首"
            onClick={() => nextSong(false)}
            className="size-10.5 rounded-full grid place-items-center text-white/85 hover:text-white hover:bg-white/12 active:scale-94 cursor-pointer transition-all"
          >
            <SkipForward className="size-5 fill-current" />
          </button>
        </div>

        <div className="relative">
          <button
            type="button"
            title={volume > 0 ? "调节音量" : "已静音"}
            aria-label={volume > 0 ? "调节音量" : "已静音"}
            aria-expanded={volumeOpen}
            onClick={() => {
              setMoreMenu(false);
              setVolumeOpen((v) => !v);
            }}
            className={`size-9.5 rounded-full grid place-items-center cursor-pointer transition-colors ${
              volumeOpen ? "bg-white/18 text-white ring-1 ring-white/14" : "text-white/55 hover:text-white hover:bg-white/10"
            }`}
          >
            {volume > 0 ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />}
          </button>

          {volumeOpen && (
            <>
              <div className="fixed inset-0 z-30" onClick={() => setVolumeOpen(false)} />
              <div className="absolute right-0 bottom-full mb-2.5 w-48 rounded-2xl border border-white/15 bg-[#131520]/94 backdrop-blur-2xl shadow-[0_24px_60px_rgba(0,0,0,0.68)] px-3 py-2.5 z-40 flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={toggleMute}
                  aria-label={volume > 0 ? "静音" : "恢复音量"}
                  className="size-7 rounded-full grid place-items-center text-white/70 hover:text-white hover:bg-white/10 cursor-pointer shrink-0 transition-colors"
                >
                  {volume > 0 ? <Volume2 className="size-3.5" /> : <VolumeX className="size-3.5" />}
                </button>
                <div className="fs-range-wrap flex-1 flex items-center">
                  <input
                    type="range"
                    aria-label="全屏音量"
                    min={0}
                    max={1}
                    step={0.01}
                    value={volume}
                    onChange={(e) => setVolume(Number(e.target.value))}
                    style={{
                      background: `linear-gradient(to right, rgba(255,255,255,0.92) ${volume * 100}%, rgba(255,255,255,0.18) ${volume * 100}%)`,
                    }}
                    className="fs-range w-full h-[3px] rounded-full"
                  />
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
