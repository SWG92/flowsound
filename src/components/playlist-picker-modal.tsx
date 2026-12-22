import { useEffect, useState } from "react";
import { ListPlus, Plus, X } from "lucide-react";
import { usePlayerStore } from "@/lib/store";
import { useToastStore } from "@/lib/toast-store";
import type { Song } from "@/lib/types";

interface PlaylistPickerModalProps {
  songs: Song[];
  onClose: () => void;
  /** 成功添加后回调（如退出多选） */
  onAdded?: () => void;
}

/** 添加到歌单弹窗：支持单曲 / 批量，并可就地新建歌单 */
export function PlaylistPickerModal({ songs, onClose, onAdded }: PlaylistPickerModalProps) {
  const playlists = usePlayerStore((s) => s.playlists);
  const addSongsToPlaylist = usePlayerStore((s) => s.addSongsToPlaylist);
  const createPlaylist = usePlayerStore((s) => s.createPlaylist);
  const showToast = useToastStore((s) => s.showToast);
  const [newName, setNewName] = useState("");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const subtitle = songs.length === 1 ? songs[0].name : `已选 ${songs.length} 首歌曲`;

  const addTo = (id: string, name: string) => {
    const n = addSongsToPlaylist(id, songs);
    if (n) {
      showToast(songs.length === 1 ? `已添加到「${name}」` : `已添加 ${n} 首到「${name}」`, "success");
    } else {
      showToast(songs.length === 1 ? `已在「${name}」中` : `所选歌曲均已在「${name}」中`, "info");
    }
    onClose();
    onAdded?.();
  };

  const createAndAdd = () => {
    const created = createPlaylist(newName);
    if (created) addTo(created.id, created.name);
  };

  return (
    <div
      className="fixed inset-0 z-[120] bg-black/55 backdrop-blur-sm grid place-items-center p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="添加到歌单"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xs rounded-2xl border border-[var(--border-strong)] bg-[var(--modal-bg)] backdrop-blur-xl p-4 shadow-[var(--shadow-elevated)] space-y-3"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold flex items-center gap-1.5">
              <ListPlus className="size-4 text-[var(--accent)]" />
              添加到歌单
            </h3>
            <p className="text-xs text-[var(--text-muted)] truncate mt-0.5">{subtitle}</p>
          </div>
          <button
            type="button"
            aria-label="关闭添加到歌单"
            onClick={onClose}
            className="size-8 shrink-0 rounded-lg grid place-items-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
          >
            <X className="size-4" />
          </button>
        </div>

        {playlists.length > 0 && (
          <div className="space-y-1 max-h-60 overflow-y-auto">
            {playlists.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => addTo(p.id, p.name)}
                className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
              >
                <span className="truncate font-medium">{p.name}</span>
                <span className="text-[var(--text-muted)] tabular-nums shrink-0 ml-2">{p.songs.length} 首</span>
              </button>
            ))}
          </div>
        )}

        <form
          className="flex items-center gap-1.5 pt-1 border-t border-[var(--border-subtle)]"
          onSubmit={(e) => {
            e.preventDefault();
            createAndAdd();
          }}
        >
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            aria-label="新歌单名称"
            placeholder={playlists.length ? "新建歌单并添加" : "还没有歌单，输入名称新建"}
            maxLength={40}
            className="flex-1 min-w-0 h-9 mt-2 px-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs outline-none focus:border-[var(--accent)]"
          />
          <button
            type="submit"
            disabled={!newName.trim()}
            aria-label="新建歌单并添加"
            className="h-9 mt-2 px-3 inline-flex items-center gap-1 rounded-xl bg-[var(--accent)] text-[var(--accent-fg)] text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed hover:opacity-90 cursor-pointer transition-opacity"
          >
            <Plus className="size-3.5" />
            新建
          </button>
        </form>
      </div>
    </div>
  );
}
