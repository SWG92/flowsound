import { useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  Play,
  Heart,
  MoreHorizontal,
  ListEnd,
  ListPlus,
  Ban,
  Trash2,
  Loader2,
  Music2,
  Download,
  CheckCircle2,
} from "lucide-react";
import { usePlayerStore } from "@/lib/store";
import { useToastStore } from "@/lib/toast-store";
import { getPlayCount, playableSongs, songKey, type PlayCounts } from "@/lib/song-list";
import { PLATFORMS } from "@/lib/platforms/types";
import { coverImage, fallbackCover } from "@/lib/utils";
import type { Song } from "@/lib/types";

function formatDur(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "--:--";
  const sec = Math.floor(ms / 1000);
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
}

interface TrackTableProps {
  songs: Song[];
  showSource?: boolean;
  counts?: PlayCounts;
  playlistId?: string;
  emptyText?: string;
}

const ROW_H = 54;

export function TrackTable({
  songs,
  showSource = true,
  counts,
  playlistId,
  emptyText = "暂无可播放歌曲",
}: TrackTableProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const currentSong = usePlayerStore((s) => s.currentSong);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const isLoading = usePlayerStore((s) => s.isLoading);
  const playSong = usePlayerStore((s) => s.playSong);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const playNext = usePlayerStore((s) => s.playNext);
  const toggleFavorite = usePlayerStore((s) => s.toggleFavorite);
  const addToBlacklist = usePlayerStore((s) => s.addToBlacklist);
  const playlists = usePlayerStore((s) => s.playlists);
  const addSongsToPlaylist = usePlayerStore((s) => s.addSongsToPlaylist);
  const removeSongFromPlaylist = usePlayerStore((s) => s.removeSongFromPlaylist);
  const favoriteKeys = usePlayerStore((s) => s.favoriteKeys);
  const downloadedKeys = usePlayerStore((s) => s.downloadedKeys);
  const downloadingKeys = usePlayerStore((s) => s.downloadingKeys);
  const deadKeys = usePlayerStore((s) => s.deadKeys);
  const downloadSong = usePlayerStore((s) => s.downloadSong);
  const blacklist = usePlayerStore((s) => s.blacklist);
  const showToast = useToastStore((s) => s.showToast);

  const favSet = useMemo(() => new Set(favoriteKeys), [favoriteKeys]);
  const dlSet = useMemo(() => new Set(downloadedKeys), [downloadedKeys]);
  const dlingSet = useMemo(() => new Set(downloadingKeys), [downloadingKeys]);
  const deadSet = useMemo(() => new Set(deadKeys), [deadKeys]);
  const visible = useMemo(
    () => playableSongs(songs, blacklist).filter((s) => {
      const k = songKey(s);
      return dlSet.has(k) || !deadSet.has(k);
    }),
    [songs, blacklist, dlSet, deadSet]
  );

  const [menuSong, setMenuSong] = useState<{ song: Song; x: number; y: number } | null>(null);
  const [playlistPicker, setPlaylistPicker] = useState<Song | null>(null);

  const virtualizer = useVirtualizer({
    count: visible.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_H,
    overscan: 8,
  });

  if (!visible.length) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center text-[var(--text-muted)] gap-2 py-16">
        <Music2 className="size-10 opacity-30" />
        <p className="text-sm">{emptyText}</p>
      </div>
    );
  }

  const openMenu = (song: Song, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const x = Math.min(e.clientX, window.innerWidth - 200);
    const y = Math.min(e.clientY, window.innerHeight - 240);
    setMenuSong({ song, x, y });
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {/* 极简表头 */}
      <div className="grid grid-cols-[2.5rem_minmax(0,1.6fr)_minmax(0,1fr)_4.5rem_5.5rem] gap-3 px-4 py-2 text-[11px] font-medium text-[var(--text-muted)] border-b border-[var(--border-subtle)] shrink-0">
        <span className="text-center">#</span>
        <span>歌曲</span>
        <span className="hidden md:block">专辑</span>
        <span className="text-right">{counts ? "次数" : "时长"}</span>
        <span />
      </div>

      {/* 虚拟滚动列表 */}
      <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto px-2 py-1">
        <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
          {virtualizer.getVirtualItems().map((vRow) => {
            const song = visible[vRow.index];
            const key = songKey(song);
            const active = !!currentSong && songKey(currentSong) === key;
            const fav = favSet.has(key);
            const downloaded = dlSet.has(key);
            const downloading = dlingSet.has(key);
            const plat = PLATFORMS[song.platform || "netease"];
            const tag = song.format || (showSource ? plat?.short : "");

            return (
              <div
                key={key}
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  width: "100%",
                  height: ROW_H,
                  transform: `translateY(${vRow.start}px)`,
                }}
                onDoubleClick={() => {
                  if (active) togglePlay();
                  else void playSong(song, visible, visible);
                }}
                onContextMenu={(e) => openMenu(song, e)}
                className={`group grid grid-cols-[2.5rem_minmax(0,1.6fr)_minmax(0,1fr)_4.5rem_5.5rem] gap-3 px-2 items-center rounded-lg transition-colors cursor-pointer ${
                  active ? "bg-[var(--bg-active)]" : "hover:bg-[var(--bg-hover)]"
                }`}
              >
                {/* 序号 / 播放态 */}
                <button
                  type="button"
                  aria-label={active && isPlaying ? `暂停 ${song.name}` : `播放 ${song.name}`}
                  onClick={() => {
                    if (active) togglePlay();
                    else void playSong(song, visible, visible);
                  }}
                  className="h-9 grid place-items-center cursor-pointer"
                >
                  {active && isLoading ? (
                    <Loader2 className="size-4 animate-spin text-[var(--accent)]" />
                  ) : active && isPlaying ? (
                    <span className="flex items-end gap-[2px] h-3.5">
                      <span className="fs-eq-bar" />
                      <span className="fs-eq-bar" />
                      <span className="fs-eq-bar" />
                    </span>
                  ) : (
                    <>
                      <span className={`text-xs tabular-nums group-hover:hidden ${active ? "text-[var(--accent)] font-semibold" : "text-[var(--text-muted)]"}`}>
                        {vRow.index + 1}
                      </span>
                      <Play className="size-3.5 hidden group-hover:block text-[var(--text-primary)] fill-current" />
                    </>
                  )}
                </button>

                {/* 封面 + 歌名 + 歌手 */}
                <div className="flex items-center gap-3 min-w-0">
                  <div className="size-10 rounded-md overflow-hidden bg-[var(--bg-elevated)] shrink-0">
                    {song.album?.picUrl ? (
                      <img
                        src={song.platform === "local" ? song.album.picUrl : coverImage(song, 100)}
                        onError={fallbackCover}
                        alt=""
                        loading="lazy"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full grid place-items-center text-[var(--text-muted)]">
                        <Music2 className="size-4 opacity-50" />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <p className={`text-[13px] font-medium truncate ${active ? "text-[var(--accent)]" : "text-[var(--text-primary)]"}`}>
                        {song.name}
                      </p>
                      {tag && (
                        <span className="shrink-0 text-[10px] leading-none px-1.5 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-muted)]">
                          {tag}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-[var(--text-secondary)] truncate mt-0.5">
                      {song.artists?.map((a) => a.name).join(" / ") || "未知歌手"}
                    </p>
                  </div>
                </div>

                {/* 专辑 */}
                <p className="hidden md:block text-xs text-[var(--text-secondary)] truncate">
                  {song.album?.name || "—"}
                </p>

                {/* 时长或播放次数 */}
                <span className="text-xs text-[var(--text-muted)] tabular-nums text-right">
                  {counts ? `${getPlayCount(counts, song)} 次` : formatDur(song.duration)}
                </span>

                {/* 快捷操作 */}
                <div className="flex items-center justify-end gap-0.5">
                  {song.platform !== "local" && (
                    <button
                      type="button"
                      disabled={downloading}
                      title={downloaded ? "已离线下载" : "下载离线听"}
                      aria-label={downloaded ? `已下载 ${song.name}` : `下载 ${song.name}`}
                      onClick={(e) => { e.stopPropagation(); void downloadSong(song); }}
                      className={`size-7 rounded-md grid place-items-center cursor-pointer transition-opacity ${
                        downloaded
                          ? "text-emerald-400 opacity-100"
                          : downloading
                            ? "text-[var(--accent)] opacity-100"
                            : "text-[var(--text-muted)] opacity-0 group-hover:opacity-100 hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {downloading ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : downloaded ? (
                        <CheckCircle2 className="size-3.5" />
                      ) : (
                        <Download className="size-3.5" />
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label={fav ? "取消收藏" : "收藏"}
                    onClick={(e) => { e.stopPropagation(); toggleFavorite(song); }}
                    className={`size-7 rounded-md grid place-items-center cursor-pointer transition-opacity ${
                      fav ? "text-[var(--accent)] opacity-100" : "text-[var(--text-muted)] opacity-0 group-hover:opacity-100 hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <Heart className={`size-3.5 ${fav ? "fill-current" : ""}`} />
                  </button>
                  <button
                    type="button"
                    aria-label={`更多操作 ${song.name}`}
                    onClick={(e) => openMenu(song, e)}
                    className="size-7 rounded-md grid place-items-center text-[var(--text-muted)] opacity-0 group-hover:opacity-100 hover:text-[var(--text-primary)] cursor-pointer transition-opacity"
                  >
                    <MoreHorizontal className="size-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 轻量右键/更多菜单 */}
      {menuSong && (
        <>
          <div className="fixed inset-0 z-[110]" onClick={() => setMenuSong(null)} />
          <div
            style={{ left: menuSong.x, top: menuSong.y }}
            className="fixed z-[111] w-44 rounded-xl border border-[var(--border-strong)] bg-[var(--modal-bg)] backdrop-blur-xl shadow-2xl p-1 text-xs"
          >
            <button
              type="button"
              onClick={() => {
                playNext(menuSong.song);
                showToast("已加入下一首播放", "info");
                setMenuSong(null);
              }}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg hover:bg-[var(--bg-hover)] cursor-pointer text-left"
            >
              <ListEnd className="size-3.5 text-[var(--text-secondary)]" />下一首播放
            </button>
            <button
              type="button"
              onClick={() => {
                setPlaylistPicker(menuSong.song);
                setMenuSong(null);
              }}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg hover:bg-[var(--bg-hover)] cursor-pointer text-left"
            >
              <ListPlus className="size-3.5 text-[var(--text-secondary)]" />添加到歌单
            </button>
            <button
              type="button"
              onClick={() => {
                toggleFavorite(menuSong.song);
                setMenuSong(null);
              }}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg hover:bg-[var(--bg-hover)] cursor-pointer text-left"
            >
              <Heart className="size-3.5 text-[var(--text-secondary)]" />
              {favSet.has(songKey(menuSong.song)) ? "取消收藏" : "收藏"}
            </button>
            {menuSong.song.platform !== "local" && (
              <button
                type="button"
                onClick={() => {
                  void downloadSong(menuSong.song);
                  setMenuSong(null);
                }}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg hover:bg-[var(--bg-hover)] cursor-pointer text-left"
              >
                <Download className="size-3.5 text-[var(--text-secondary)]" />
                {dlSet.has(songKey(menuSong.song)) ? "已离线下载" : "下载离线收听"}
              </button>
            )}
            {playlistId && (
              <button
                type="button"
                onClick={() => {
                  removeSongFromPlaylist(playlistId, menuSong.song);
                  showToast("已从歌单移除", "info");
                  setMenuSong(null);
                }}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg hover:bg-[var(--bg-hover)] text-rose-400 cursor-pointer text-left"
              >
                <Trash2 className="size-3.5" />从歌单移除
              </button>
            )}
            <div className="my-1 border-t border-[var(--border-subtle)]" />
            <button
              type="button"
              onClick={() => {
                addToBlacklist(menuSong.song);
                showToast("已加入黑名单", "info");
                setMenuSong(null);
              }}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg hover:bg-rose-500/10 text-rose-400 cursor-pointer text-left"
            >
              <Ban className="size-3.5" />拉黑此曲
            </button>
          </div>
        </>
      )}

      {/* 添加到歌单弹窗 */}
      {playlistPicker && (
        <div
          className="fixed inset-0 z-[120] bg-black/55 backdrop-blur-sm grid place-items-center p-4"
          onClick={() => setPlaylistPicker(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xs rounded-2xl border border-[var(--border-strong)] bg-[var(--modal-bg)] p-4 shadow-2xl space-y-3"
          >
            <h3 className="text-sm font-semibold">添加到歌单</h3>
            {playlists.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)] py-4 text-center">请先在左侧栏新建歌单</p>
            ) : (
              <div className="space-y-1 max-h-60 overflow-y-auto">
                {playlists.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      const n = addSongsToPlaylist(p.id, [playlistPicker]);
                      showToast(n ? `已添加到「${p.name}」` : `已在「${p.name}」中`, n ? "success" : "info");
                      setPlaylistPicker(null);
                    }}
                    className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs hover:bg-[var(--bg-hover)] cursor-pointer"
                  >
                    <span className="truncate font-medium">{p.name}</span>
                    <span className="text-[var(--text-muted)] tabular-nums">{p.songs.length} 首</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
