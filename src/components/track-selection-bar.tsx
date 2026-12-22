import { CheckCheck, Download, Heart, ListEnd, ListPlus, Play, Trash2, X } from "lucide-react";
import { usePlayerStore } from "@/lib/store";
import { useToastStore } from "@/lib/toast-store";
import { songKey } from "@/lib/song-list";
import type { Song } from "@/lib/types";

interface TrackSelectionBarProps {
  songs: Song[];
  total: number;
  allSelected: boolean;
  playlistId?: string;
  onToggleAll: () => void;
  onAddToPlaylist: () => void;
  onClear: () => void;
}

const btn =
  "h-9 min-w-9 px-2.5 inline-flex items-center justify-center gap-1.5 rounded-xl text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors";

/** 多选批量操作栏：播放 / 加入队列 / 加入歌单 / 收藏 / 下载 / 从歌单移除 */
export function TrackSelectionBar({
  songs,
  total,
  allSelected,
  playlistId,
  onToggleAll,
  onAddToPlaylist,
  onClear,
}: TrackSelectionBarProps) {
  const favoriteKeys = usePlayerStore((s) => s.favoriteKeys);
  const showToast = useToastStore((s) => s.showToast);
  const count = songs.length;
  const none = count === 0;
  const allFav = !none && songs.every((s) => favoriteKeys.includes(songKey(s)));
  const hasRemote = songs.some((s) => s.platform !== "local");

  const playSelected = () => {
    if (none) return;
    void usePlayerStore.getState().playSong(songs[0], songs, songs);
    onClear();
  };

  const enqueue = () => {
    if (none) return;
    const st = usePlayerStore.getState();
    if (!st.currentSong) {
      void st.playSong(songs[0], songs, songs);
      onClear();
      return;
    }
    const n = st.appendQueue(songs);
    showToast(n ? `已加入播放队列 ${n} 首` : "所选歌曲已在播放队列中", n ? "success" : "info");
    onClear();
  };

  const toggleFav = () => {
    if (none) return;
    const n = usePlayerStore.getState().setFavoriteMany(songs, !allFav);
    showToast(allFav ? `已取消收藏 ${n} 首` : `已收藏 ${n} 首`, allFav ? "info" : "success");
  };

  const download = () => {
    if (none) return;
    usePlayerStore.getState().requestBatchDownload(songs);
  };

  const removeFromPlaylist = () => {
    if (none || !playlistId) return;
    const n = usePlayerStore.getState().removeSongsFromPlaylist(playlistId, songs);
    showToast(`已从歌单移除 ${n} 首`, "info");
    onClear();
  };

  return (
    <div
      role="toolbar"
      aria-label="批量操作"
      className="mx-3 mb-2 mt-1 shrink-0 flex items-center gap-1 flex-wrap rounded-2xl border border-[var(--border-strong)] bg-[var(--modal-bg)] backdrop-blur-xl shadow-[var(--shadow-elevated)] px-2 py-1.5"
    >
      <span className="px-2 text-xs font-semibold tabular-nums text-[var(--text-primary)]" aria-live="polite">
        已选 <span className="text-[var(--accent)]">{count}</span> / {total}
      </span>
      <button type="button" onClick={onToggleAll} className={btn} aria-pressed={allSelected}>
        <CheckCheck className="size-4" />
        <span className="hidden sm:inline">{allSelected ? "取消全选" : "全选"}</span>
      </button>
      <span className="w-px h-5 bg-[var(--border-subtle)] mx-0.5" aria-hidden="true" />
      <button type="button" disabled={none} onClick={playSelected} className={btn} aria-label="播放所选">
        <Play className="size-4" />
        <span className="hidden sm:inline">播放</span>
      </button>
      <button type="button" disabled={none} onClick={enqueue} className={btn} aria-label="加入播放队列">
        <ListEnd className="size-4" />
        <span className="hidden md:inline">加入队列</span>
      </button>
      <button type="button" disabled={none} onClick={onAddToPlaylist} className={btn} aria-label="批量添加到歌单">
        <ListPlus className="size-4" />
        <span className="hidden md:inline">加入歌单</span>
      </button>
      <button type="button" disabled={none} onClick={toggleFav} className={btn} aria-label={allFav ? "批量取消收藏" : "批量收藏"}>
        <Heart className={`size-4 ${allFav ? "fill-current text-[var(--accent)]" : ""}`} />
        <span className="hidden md:inline">{allFav ? "取消收藏" : "收藏"}</span>
      </button>
      {hasRemote && (
        <button type="button" disabled={none} onClick={download} className={btn} aria-label="批量下载">
          <Download className="size-4" />
          <span className="hidden md:inline">下载</span>
        </button>
      )}
      {playlistId && (
        <button
          type="button"
          disabled={none}
          onClick={removeFromPlaylist}
          className={`${btn} hover:!text-rose-400 hover:!bg-rose-500/10`}
          aria-label="批量从歌单移除"
        >
          <Trash2 className="size-4" />
          <span className="hidden md:inline">移除</span>
        </button>
      )}
      <button type="button" onClick={onClear} className={`${btn} ml-auto`} aria-label="退出多选">
        <X className="size-4" />
      </button>
    </div>
  );
}
