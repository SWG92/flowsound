import { useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  Play,
  Pause,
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
  ListChecks,
  Square,
  SquareCheck,
  SquareMinus,
  UserRoundSearch,
  Disc3,
  Copy,
} from "lucide-react";
import { usePlayerStore } from "@/lib/store";
import { useTrackSelection } from "@/hooks/use-track-selection";
import { PlaylistPickerModal } from "@/components/playlist-picker-modal";
import { TrackSelectionBar } from "@/components/track-selection-bar";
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

const ROW_H = 56;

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
  const removeSongFromPlaylist = usePlayerStore((s) => s.removeSongFromPlaylist);
  const favoriteKeys = usePlayerStore((s) => s.favoriteKeys);
  const downloadedKeys = usePlayerStore((s) => s.downloadedKeys);
  const downloadingKeys = usePlayerStore((s) => s.downloadingKeys);
  const deadKeys = usePlayerStore((s) => s.deadKeys);
  const requestDownload = usePlayerStore((s) => s.requestDownload);
  const navigate = usePlayerStore((s) => s.navigate);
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
  const [playlistPicker, setPlaylistPicker] = useState<{ songs: Song[]; batch: boolean } | null>(null);
  const selection = useTrackSelection(visible, playlistId);

  useEffect(() => {
    if (!menuSong) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setMenuSong(null);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [menuSong]);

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
    const x = Math.min(e.clientX, window.innerWidth - 210);
    const y = Math.min(e.clientY, window.innerHeight - 296);
    setMenuSong({ song, x, y });
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {/* 极简表头 */}
      <div className="grid grid-cols-[2.5rem_minmax(0,1.6fr)_minmax(0,1fr)_4.5rem_6.5rem] gap-3 px-4.5 py-2.5 text-[11px] font-medium tracking-wide text-[var(--text-muted)] border-b border-[var(--border-subtle)] shrink-0">
        {selection.active ? (
          <button
            type="button"
            role="checkbox"
            aria-checked={selection.allSelected ? true : selection.selected.size ? "mixed" : false}
            aria-label="全选歌曲"
            onClick={selection.toggleAll}
            className="grid place-items-center -my-1.5 h-8 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            {selection.allSelected ? (
              <SquareCheck className="size-4 text-[var(--accent)]" />
            ) : selection.selected.size ? (
              <SquareMinus className="size-4 text-[var(--accent)]" />
            ) : (
              <Square className="size-4" />
            )}
          </button>
        ) : (
          <span className="text-center">#</span>
        )}
        <span>歌曲</span>
        <span className="hidden md:block">专辑</span>
        <span className="text-right">{counts ? "次数" : "时长"}</span>
        <span className="flex justify-end">
          {!selection.active && (
            <button
              type="button"
              onClick={selection.enterSelectMode}
              title="多选（Ctrl / Shift + 点击）"
              aria-label="多选歌曲"
              className="-my-1.5 h-8 px-2 inline-flex items-center gap-1 rounded-lg text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
            >
              <ListChecks className="size-3.5" />
              多选
            </button>
          )}
        </span>
      </div>

      {/* 虚拟滚动列表 */}
      <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto px-2 py-1.5">
        <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
          {virtualizer.getVirtualItems().map((vRow) => {
            const song = visible[vRow.index];
            const key = songKey(song);
            const active = !!currentSong && songKey(currentSong) === key;
            const checked = selection.selected.has(key);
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
                onClick={(e) => { selection.handleRowClick(vRow.index, e); }}
                onDoubleClick={() => {
                  if (selection.active) return;
                  if (active) togglePlay();
                  else void playSong(song, visible, visible);
                }}
                onContextMenu={(e) => openMenu(song, e)}
                aria-selected={selection.active ? checked : undefined}
                className={`group grid grid-cols-[2.5rem_minmax(0,1.6fr)_minmax(0,1fr)_4.5rem_6.5rem] gap-3 px-2.5 items-center rounded-xl select-none transition-colors duration-150 cursor-pointer ${
                  checked
                    ? "bg-[var(--accent-soft)] ring-1 ring-inset ring-[var(--accent)]/40"
                    : active
                      ? "bg-[var(--accent-soft)]"
                      : "hover:bg-[var(--bg-hover)]"
                }`}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute left-0.5 top-2.5 bottom-2.5 w-[3px] rounded-full bg-[var(--accent)]"
                  />
                )}

                {/* 多选勾选框 / 序号 / 播放态 */}
                {selection.active ? (
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={checked}
                    aria-label={`选择 ${song.name}`}
                    onClick={(e) => { e.stopPropagation(); selection.handleRowClick(vRow.index, e); }}
                    className="h-9 grid place-items-center cursor-pointer text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    {checked ? <SquareCheck className="size-4 text-[var(--accent)]" /> : <Square className="size-4" />}
                  </button>
                ) : (
                <button
                  type="button"
                  aria-label={active && isPlaying ? `暂停 ${song.name}` : `播放 ${song.name}`}
                  onClick={(e) => {
                    if (e.ctrlKey || e.metaKey || e.shiftKey) return;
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
                )}

                {/* 封面 + 歌名 + 歌手 */}
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    onClick={(e) => {
                      e.stopPropagation();
                      if (selection.handleRowClick(vRow.index, e)) return;
                      if (active) togglePlay();
                      else void playSong(song, visible, visible);
                    }}
                    className="relative size-10 rounded-lg overflow-hidden bg-[var(--bg-elevated)] shrink-0 ring-1 ring-black/5 dark:ring-white/10 shadow-xs cursor-pointer"
                  >
                    {song.album?.picUrl ? (
                      <img
                        src={song.platform === "local" ? song.album.picUrl : coverImage(song, 160)}
                        onError={fallbackCover}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                      />
                    ) : (
                      <div className="w-full h-full grid place-items-center text-[var(--text-muted)]">
                        <Music2 className="size-4 opacity-50" />
                      </div>
                    )}
                    <span
                      aria-hidden="true"
                      className={`absolute inset-0 bg-black/45 backdrop-blur-[1px] grid place-items-center text-white transition-opacity duration-150 ${
                        active && isLoading ? "opacity-100" : "opacity-0 group-hover:opacity-100"
                      }`}
                    >
                      {active && isLoading ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : active && isPlaying ? (
                        <Pause className="size-4 fill-current" />
                      ) : (
                        <Play className="size-4 fill-current ml-0.5" />
                      )}
                    </span>
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <p className={`text-[13px] font-medium truncate ${active ? "text-[var(--accent)] font-semibold" : "text-[var(--text-primary)]"}`}>
                        {song.name}
                      </p>
                      {tag && (
                        <span className="shrink-0 text-[10px] leading-none px-1.5 py-0.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-muted)]">
                          {tag}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-[var(--text-secondary)] truncate mt-0.5">
                      {song.artists?.length
                        ? song.artists.map((a, idx) => (
                            <span key={`${a.id}-${a.name}-${idx}`}>
                              {idx > 0 && " / "}
                              <span
                                title={selection.active ? undefined : `查看歌手：${a.name}`}
                                onClick={(e) => {
                                  if (selection.active || e.ctrlKey || e.metaKey || e.shiftKey || !a.name.trim()) return;
                                  e.stopPropagation();
                                  navigate("artist", {
                                    artist: {
                                      id: !song.platform || song.platform === "netease" ? a.id : 0,
                                      name: a.name.trim(),
                                      picUrl: a.picUrl,
                                    },
                                  });
                                }}
                                className={
                                  selection.active
                                    ? ""
                                    : "hover:text-[var(--text-primary)] hover:underline underline-offset-2 cursor-pointer transition-colors"
                                }
                              >
                                {a.name}
                              </span>
                            </span>
                          ))
                        : "未知歌手"}
                    </p>
                  </div>
                </div>

                {/* 专辑 */}
                <p className="hidden md:block text-xs text-[var(--text-secondary)] truncate">
                  {song.album?.name ? (
                    <span
                      title={selection.active ? undefined : `查看专辑：${song.album.name}`}
                      onClick={(e) => {
                        if (selection.active || e.ctrlKey || e.metaKey || e.shiftKey || !song.album.name.trim()) return;
                        e.stopPropagation();
                        navigate("album", {
                          album: {
                            id: !song.platform || song.platform === "netease" ? song.album.id : 0,
                            name: song.album.name.trim(),
                            artist: song.artists?.[0]?.name?.trim() || "",
                            picUrl: song.album.picUrl,
                          },
                        });
                      }}
                      className={
                        selection.active
                          ? ""
                          : "hover:text-[var(--text-primary)] hover:underline underline-offset-2 cursor-pointer transition-colors"
                      }
                    >
                      {song.album.name}
                    </span>
                  ) : (
                    "—"
                  )}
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
                      onClick={(e) => { e.stopPropagation(); requestDownload(song); }}
                      className={`size-8 rounded-lg grid place-items-center cursor-pointer transition-all hover:bg-[var(--bg-hover)] ${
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
                    className={`size-8 rounded-lg grid place-items-center cursor-pointer transition-all hover:bg-[var(--bg-hover)] ${
                      fav ? "text-[var(--accent)] opacity-100" : "text-[var(--text-muted)] opacity-0 group-hover:opacity-100 hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <Heart className={`size-3.5 ${fav ? "fill-current" : ""}`} />
                  </button>
                  <button
                    type="button"
                    aria-label={`更多操作 ${song.name}`}
                    onClick={(e) => openMenu(song, e)}
                    className="size-8 rounded-lg grid place-items-center text-[var(--text-muted)] opacity-0 group-hover:opacity-100 hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-all"
                  >
                    <MoreHorizontal className="size-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {selection.active && (
        <TrackSelectionBar
          songs={selection.selectedSongs}
          total={visible.length}
          allSelected={selection.allSelected}
          playlistId={playlistId}
          onToggleAll={selection.toggleAll}
          onAddToPlaylist={() => setPlaylistPicker({ songs: selection.selectedSongs, batch: true })}
          onClear={selection.clear}
        />
      )}

      {/* 轻量右键/更多菜单 */}
      {menuSong && (
        <>
          <div className="fixed inset-0 z-[110]" onClick={() => setMenuSong(null)} />
          <div
            data-context-menu="true"
            style={{ left: menuSong.x, top: menuSong.y }}
            className="fixed z-[111] w-48 rounded-2xl border border-[var(--border-strong)] bg-[var(--modal-bg)] backdrop-blur-xl shadow-[var(--shadow-elevated)] p-1.5 text-xs"
          >
            <button
              type="button"
              onClick={() => {
                playNext(menuSong.song);
                showToast("已加入下一首播放", "info");
                setMenuSong(null);
              }}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl hover:bg-[var(--bg-hover)] transition-colors cursor-pointer text-left"
            >
              <ListEnd className="size-3.5 text-[var(--text-secondary)]" />下一首播放
            </button>
            <button
              type="button"
              onClick={() => {
                setPlaylistPicker({ songs: [menuSong.song], batch: false });
                setMenuSong(null);
              }}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl hover:bg-[var(--bg-hover)] transition-colors cursor-pointer text-left"
            >
              <ListPlus className="size-3.5 text-[var(--text-secondary)]" />添加到歌单
            </button>
            <button
              type="button"
              onClick={() => {
                toggleFavorite(menuSong.song);
                setMenuSong(null);
              }}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl hover:bg-[var(--bg-hover)] transition-colors cursor-pointer text-left"
            >
              <Heart className="size-3.5 text-[var(--text-secondary)]" />
              {favSet.has(songKey(menuSong.song)) ? "取消收藏" : "收藏"}
            </button>
            {menuSong.song.platform !== "local" && (
              <button
                type="button"
                onClick={() => {
                  requestDownload(menuSong.song);
                  setMenuSong(null);
                }}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl hover:bg-[var(--bg-hover)] transition-colors cursor-pointer text-left"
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
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl hover:bg-rose-500/10 text-rose-400 transition-colors cursor-pointer text-left"
              >
                <Trash2 className="size-3.5" />从歌单移除
              </button>
            )}
            {menuSong.song.artists?.[0]?.name && (
              <button
                type="button"
                onClick={() => {
                  const first = menuSong.song.artists[0];
                  const name = first.name.trim();
                  const isNetease = !menuSong.song.platform || menuSong.song.platform === "netease";
                  setMenuSong(null);
                  if (name) {
                    navigate("artist", {
                      artist: { id: isNetease ? first.id : 0, name, picUrl: first.picUrl },
                    });
                  }
                }}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl hover:bg-[var(--bg-hover)] transition-colors cursor-pointer text-left"
              >
                <UserRoundSearch className="size-3.5 text-[var(--text-secondary)] shrink-0" />
                <span className="truncate">查看歌手「{menuSong.song.artists[0].name}」</span>
              </button>
            )}
            {menuSong.song.album?.name?.trim() && (
              <button
                type="button"
                onClick={() => {
                  const alb = menuSong.song.album;
                  const name = alb.name.trim();
                  const isNetease = !menuSong.song.platform || menuSong.song.platform === "netease";
                  const artist = menuSong.song.artists?.[0]?.name?.trim() || "";
                  setMenuSong(null);
                  if (name) {
                    navigate("album", {
                      album: {
                        id: isNetease ? alb.id : 0,
                        name,
                        artist,
                        picUrl: alb.picUrl,
                      },
                    });
                  }
                }}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl hover:bg-[var(--bg-hover)] transition-colors cursor-pointer text-left"
              >
                <Disc3 className="size-3.5 text-[var(--text-secondary)] shrink-0" />
                <span className="truncate">查看专辑「{menuSong.song.album.name}」</span>
              </button>
            )}
            {!selection.active && (
              <button
                type="button"
                onClick={() => {
                  const idx = visible.findIndex((s) => songKey(s) === songKey(menuSong.song));
                  selection.enterSelectMode();
                  if (idx >= 0) selection.toggleAt(idx);
                  setMenuSong(null);
                }}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl hover:bg-[var(--bg-hover)] transition-colors cursor-pointer text-left"
              >
                <ListChecks className="size-3.5 text-[var(--text-secondary)]" />多选
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                const artists = (menuSong.song.artists || [])
                  .map((a) => a.name.trim())
                  .filter(Boolean)
                  .join(" / ");
                const label = artists ? `${menuSong.song.name} - ${artists}` : menuSong.song.name;
                setMenuSong(null);
                if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
                  void navigator.clipboard
                    .writeText(label)
                    .then(() => showToast(`已复制「${label}」`, "success"))
                    .catch(() => showToast("复制失败，请检查剪贴板权限", "warning"));
                } else {
                  showToast("当前环境不支持自动复制", "warning");
                }
              }}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl hover:bg-[var(--bg-hover)] transition-colors cursor-pointer text-left"
            >
              <Copy className="size-3.5 text-[var(--text-secondary)] shrink-0" />
              <span>复制歌名与歌手</span>
            </button>
            <div className="my-1.5 border-t border-[var(--border-subtle)]" />
            <button
              type="button"
              onClick={() => {
                addToBlacklist(menuSong.song);
                showToast("已加入黑名单", "info");
                setMenuSong(null);
              }}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl hover:bg-rose-500/10 text-rose-400 transition-colors cursor-pointer text-left"
            >
              <Ban className="size-3.5" />拉黑此曲
            </button>
          </div>
        </>
      )}

      {/* 添加到歌单弹窗（单曲 / 批量） */}
      {playlistPicker && (
        <PlaylistPickerModal
          songs={playlistPicker.songs}
          onClose={() => setPlaylistPicker(null)}
          onAdded={playlistPicker.batch ? selection.clear : undefined}
        />
      )}
    </div>
  );
}
