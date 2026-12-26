import { useState } from "react";
import {
  Heart,
  Loader2,
  MoreHorizontal,
  Music2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from "lucide-react";
import { usePlayerStore } from "@/lib/store";
import { audioPlayer } from "@/lib/audio-player";
import { songKey } from "@/lib/song-list";
import { AUDIO_QUALITY } from "@/lib/constants";
import { isTauri, toggleDesktopLyrics } from "@/lib/backend";
import { fallbackCover } from "@/lib/utils";
import type { MusicPlatform, PlayMode, Song } from "@/lib/types";
import { FullPlayerMoreMenu } from "./full-player-more-menu";

function fmt(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  return `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;
}

interface ArtworkStageProps {
  currentSong: Song;
  coverUrl: string | null;
  vinylMode: boolean;
  onToggleVinyl: () => void;
  hasLyrics: boolean;
  hasTrans: boolean;
  lyricTrans: boolean;
  onToggleTrans: () => void;
  hasWordByWord: boolean;
  durationDiffSec: number;
  uiIdle: boolean;
  hiddenOnMobile: boolean;
  moreMenu: boolean;
  setMoreMenu: React.Dispatch<React.SetStateAction<boolean>>;
  volumeOpen: boolean;
  setVolumeOpen: React.Dispatch<React.SetStateAction<boolean>>;
  onOpenCalibration: () => void;
  onOpenLyricPicker: () => void;
  onOpenEQ: () => void;
  onOpenComments?: () => void;
  floatingLyricsOn?: boolean;
  onToggleFloatingLyrics?: () => void;
}

export function ArtworkStage({
  currentSong,
  coverUrl,
  vinylMode,
  onToggleVinyl,
  hasLyrics,
  hasTrans,
  lyricTrans,
  onToggleTrans,
  hasWordByWord,
  durationDiffSec,
  uiIdle,
  hiddenOnMobile,
  moreMenu,
  setMoreMenu,
  volumeOpen,
  setVolumeOpen,
  onOpenCalibration,
  onOpenLyricPicker,
  onOpenEQ,
  onOpenComments,
  floatingLyricsOn = false,
  onToggleFloatingLyrics,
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
  const lyricOffset = usePlayerStore((s) => s.lyricOffset);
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
  const desktop = isTauri();

  const cycleMode = () => {
    const order: PlayMode[] = ["list", "single", "shuffle"];
    setPlayMode(order[(order.indexOf(playMode) + 1) % order.length]);
  };

  const displayTime = draggingTime ?? currentTime;
  const pct = duration > 0 ? Math.min(100, (displayTime / duration) * 100) : 0;
  const activePlat = (audioSource?.platform || currentSong.platform || "netease") as MusicPlatform;
  const sourceChoices: MusicPlatform[] = hasCustom
    ? ["netease", "migu", "kugou", "kuwo", "qq", "bilibili", "custom"]
    : ["netease", "migu", "kugou", "kuwo", "qq", "bilibili"];
  const qualityBadge =
    currentSong.platform === "local"
      ? currentSong.format || "无损"
      : AUDIO_QUALITY[audioQuality]?.short || "320K";
  const hasOffset = Math.abs(lyricOffset) >= 0.01;
  const hasDurationDrift = durationDiffSec >= 4.5 && !hasOffset;
  const controlsHidden = uiIdle && draggingTime === null && !moreMenu && !volumeOpen;

  // 若专辑名与歌曲名完全相同（如单曲发行），不再在副标题重复展示同一串名字
  const albumName = currentSong.album?.name?.trim() || "";
  const showDistinctAlbum =
    albumName.length > 0 &&
    albumName.toLowerCase() !== currentSong.name.trim().toLowerCase();

  return (
    <div
      className={`w-full max-w-[372px] xl:max-w-[404px] mx-auto flex flex-col min-w-0 transition-transform duration-700 ease-[var(--ease-smooth)] ${
        controlsHidden ? "lg:translate-y-[26px]" : "translate-y-0"
      } ${hiddenOnMobile ? "hidden lg:flex" : "flex"}`}
    >
      {/* 封面 / 纯净黑曜石黑胶舞台（单击封面直接平滑切换样式） */}
      <div className="relative">
        {coverUrl && (
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute -inset-9 rounded-[48px] overflow-hidden blur-[62px] saturate-[1.85] transition-all duration-700 ease-[var(--ease-smooth)] ${
              isPlaying ? "opacity-66 scale-105" : "opacity-25 scale-92"
            }`}
          >
            <img src={coverUrl} alt="" decoding="async" referrerPolicy="no-referrer" className="w-full h-full object-cover scale-115" />
          </div>
        )}

        <button
          type="button"
          onClick={onToggleVinyl}
          aria-label={vinylMode ? "切换经典封面" : "切换黑胶唱片模式"}
          aria-pressed={vinylMode}
          title={vinylMode ? "点击切换经典封面 (V)" : "点击切换黑胶唱片 (V)"}
          className="relative w-full aspect-square grid place-items-center cursor-pointer group focus-visible:rounded-[30px]"
        >
          {vinylMode ? (
            <div className="relative w-[94%] aspect-square rounded-full p-2.5 bg-white/[0.035] ring-1 ring-white/12 shadow-[0_40px_96px_rgba(0,0,0,0.78)] transition-transform duration-500 ease-[var(--ease-smooth)] group-hover:scale-[1.015]">
              <div
                className="fs-vinyl-disc relative w-full h-full rounded-full grid place-items-center ring-1 ring-white/14"
                style={{ animationPlayState: isPlaying ? "running" : "paused" }}
              >
                <div className="w-[62%] aspect-square rounded-full overflow-hidden ring-[6px] ring-[#0c0d13] shadow-[0_0_0_1px_rgba(255,255,255,0.14),inset_0_2px_12px_rgba(0,0,0,0.55)] bg-[#0b0c12]">
                  {coverUrl ? (
                    <img
                      src={coverUrl}
                      onError={fallbackCover}
                      alt={currentSong.name}
                      decoding="async"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full grid place-items-center text-white/30">
                      <Music2 className="size-14" />
                    </div>
                  )}
                </div>
                <span className="pointer-events-none absolute size-3 rounded-full bg-[#0a0b10] ring-2 ring-white/24 shadow-inner" />
              </div>
            </div>
          ) : (
            <div
              className={`relative w-full h-full rounded-[28px] overflow-hidden bg-[#0a0b11] shadow-[0_42px_100px_rgba(0,0,0,0.76),0_14px_34px_rgba(0,0,0,0.46)] ring-1 ring-white/14 transition-all duration-700 ease-[var(--ease-smooth)] ${
                isPlaying ? "scale-100 opacity-100" : "scale-[0.94] opacity-90"
              }`}
            >
              {coverUrl ? (
                <img
                  src={coverUrl}
                  onError={fallbackCover}
                  alt={currentSong.name}
                  decoding="async"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full grid place-items-center text-white/30">
                  <Music2 className="size-16" />
                </div>
              )}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 rounded-[28px] ring-1 ring-inset ring-white/14 bg-gradient-to-br from-white/[0.09] via-transparent to-black/[0.2]"
              />
            </div>
          )}
        </button>
      </div>

      {/* 极简曲目元数据 + 无底框微光收藏/更多 */}
      <div className="mt-7 flex items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-[21px] font-bold tracking-tight text-white/96 truncate leading-snug">
            {currentSong.name}
          </h2>
          <p className="text-[13.5px] text-white/54 truncate mt-0.5">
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
                  className="hover:text-white/90 hover:underline underline-offset-3 cursor-pointer transition-colors"
                >
                  {a.name}
                </span>
              </span>
            ))}
            {showDistinctAlbum && (
              <>
                <span className="mx-1.5 text-white/30">·</span>
                <span
                  title={`查看专辑：${albumName}`}
                  onClick={() => {
                    setShowFullPlayer(false);
                    navigate("album", {
                      album: {
                        id:
                          !currentSong.platform || currentSong.platform === "netease"
                            ? currentSong.album.id
                            : 0,
                        name: albumName,
                        artist: currentSong.artists?.[0]?.name?.trim() || "",
                        picUrl: currentSong.album.picUrl,
                      },
                    });
                  }}
                  className="hover:text-white/90 hover:underline underline-offset-3 cursor-pointer transition-colors"
                >
                  {albumName}
                </span>
              </>
            )}
          </p>
        </div>

        <div
          className={`flex items-center gap-0.5 shrink-0 relative transition-opacity duration-500 ${
            controlsHidden ? "opacity-0 pointer-events-none" : "opacity-100"
          }`}
        >
          <button
            type="button"
            title={fav ? "取消收藏" : "收藏"}
            onClick={() => toggleFavorite(currentSong)}
            className={`size-8.5 rounded-full grid place-items-center cursor-pointer transition-all active:scale-92 ${
              fav
                ? "text-rose-400 hover:bg-white/10"
                : "text-white/44 hover:text-white/90 hover:bg-white/10"
            }`}
          >
            <Heart className={`size-[17px] ${fav ? "fill-current" : ""}`} />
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
            className={`relative size-8.5 rounded-full grid place-items-center cursor-pointer transition-colors ${
              moreMenu
                ? "bg-white/16 text-white"
                : "text-white/44 hover:text-white/90 hover:bg-white/10"
            }`}
          >
            <MoreHorizontal className="size-[18px]" />
          </button>

          {moreMenu && (
            <FullPlayerMoreMenu
              currentSong={currentSong}
              activePlat={activePlat}
              qualityBadge={qualityBadge}
              sourceChoices={sourceChoices}
              switchingSource={switchingSource}
              vinylMode={vinylMode}
              playMode={playMode}
              floatingLyricsOn={floatingLyricsOn}
              hasLyrics={hasLyrics}
              hasTrans={hasTrans}
              lyricTrans={lyricTrans}
              hasWordByWord={hasWordByWord}
              hasOffset={hasOffset}
              hasDurationDrift={hasDurationDrift}
              lyricOffset={lyricOffset}
              isDownloaded={isDownloaded}
              isDownloading={isDownloading}
              onClose={() => setMoreMenu(false)}
              onSwitchSource={(p) => { void switchSource(p); }}
              onToggleVinyl={onToggleVinyl}
              onCycleMode={cycleMode}
              onToggleFloatingLyrics={() => {
                if (onToggleFloatingLyrics) onToggleFloatingLyrics();
                else if (desktop) void toggleDesktopLyrics();
              }}
              onToggleTrans={onToggleTrans}
              onOpenCalibration={onOpenCalibration}
              onOpenLyricPicker={onOpenLyricPicker}
              onOpenEQ={onOpenEQ}
              onOpenComments={onOpenComments}
              onRequestDownload={requestDownload}
            />
          )}
        </div>
      </div>

      {/* 单一极简流光进度丝线（去除重复波形线，静止时自动淡化为呼吸细线） */}
      <div className="mt-5">
        <div
          className={`fs-range-wrap flex items-center h-4 transition-opacity duration-500 ${
            controlsHidden ? "opacity-36" : "opacity-100"
          }`}
        >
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
              background: `linear-gradient(to right, rgba(255,255,255,0.92) ${pct}%, rgba(255,255,255,0.15) ${pct}%)`,
              boxShadow: controlsHidden ? undefined : "0 0 14px rgba(var(--fs-glow, 255, 198, 212), 0.34)",
            }}
            className="fs-range w-full h-[3px] rounded-full"
          />
        </div>
        <div
          className={`flex justify-between text-[11px] font-medium tabular-nums text-white/38 mt-0.5 transition-opacity duration-500 ${
            controlsHidden ? "opacity-0" : "opacity-100"
          }`}
        >
          <span>{fmt(displayTime)}</span>
          <span>{fmt(duration)}</span>
        </div>
      </div>

      {/* 无底框雕塑感极简播控行（静止时整体隐去，彻底释放画面焦点） */}
      <div
        className={`mt-2.5 relative flex items-center justify-center transition-opacity duration-500 ${
          controlsHidden ? "opacity-0 pointer-events-none" : "opacity-100"
        }`}
      >
        <div className="flex items-center gap-8">
          <button
            type="button"
            aria-label="上一首"
            onClick={prevSong}
            className="size-10 rounded-full grid place-items-center text-white/76 hover:text-white hover:bg-white/10 active:scale-92 cursor-pointer transition-all"
          >
            <SkipBack className="size-5 fill-current" />
          </button>
          <button
            type="button"
            aria-label={isPlaying ? "暂停" : "播放"}
            onClick={togglePlay}
            className="size-12 rounded-full grid place-items-center text-white hover:bg-white/12 hover:scale-106 active:scale-94 drop-shadow-[0_4px_18px_rgba(255,255,255,0.22)] cursor-pointer transition-all duration-200"
          >
            {isLoading ? (
              <Loader2 className="size-6 animate-spin" />
            ) : isPlaying ? (
              <Pause className="size-7 fill-current" />
            ) : (
              <Play className="size-7 fill-current ml-0.5" />
            )}
          </button>
          <button
            type="button"
            aria-label="下一首"
            onClick={() => nextSong(false)}
            className="size-10 rounded-full grid place-items-center text-white/76 hover:text-white hover:bg-white/10 active:scale-92 cursor-pointer transition-all"
          >
            <SkipForward className="size-5 fill-current" />
          </button>
        </div>

        <div
          className="absolute right-0"
          onWheel={(e) => {
            e.preventDefault();
            setVolume(volume + (e.deltaY < 0 ? 0.05 : -0.05));
          }}
        >
          <button
            type="button"
            title={volume > 0 ? "调节音量" : "已静音"}
            aria-label={volume > 0 ? "调节音量" : "已静音"}
            aria-expanded={volumeOpen}
            onClick={() => {
              setMoreMenu(false);
              setVolumeOpen((v) => !v);
            }}
            className={`size-8.5 rounded-full grid place-items-center cursor-pointer transition-colors ${
              volumeOpen
                ? "bg-white/16 text-white"
                : "text-white/42 hover:text-white/90 hover:bg-white/10"
            }`}
          >
            {volume > 0 ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />}
          </button>

          {volumeOpen && (
            <>
              <div className="fixed inset-0 z-30" onClick={() => setVolumeOpen(false)} />
              <div className="absolute right-0 bottom-full mb-2.5 w-46 rounded-2xl border border-white/14 bg-[#11131d]/94 backdrop-blur-2xl shadow-[0_24px_60px_rgba(0,0,0,0.7)] px-3 py-2.5 z-40 flex items-center gap-2.5">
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
