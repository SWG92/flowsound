import { useEffect, useMemo, useRef, useState } from "react";
import { X, Trash2, Search, Play, Music2, ArrowUp, ArrowDown, ListPlus, Check, GripVertical, LocateFixed, Shuffle } from "lucide-react";
import { usePlayerStore } from "@/lib/store";
import { useToastStore } from "@/lib/toast-store";
import { songKey } from "@/lib/song-list";
import { coverImage, fallbackCover } from "@/lib/utils";

function defaultQueuePlaylistName() {
  const now = new Date();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  return `播放队列 ${mm}-${dd}`;
}

export function QueueDrawer() {
  const open = usePlayerStore((s) => s.showQueue);
  const setOpen = usePlayerStore((s) => s.setShowQueue);
  const queue = usePlayerStore((s) => s.queue);
  const currentSong = usePlayerStore((s) => s.currentSong);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const playSong = usePlayerStore((s) => s.playSong);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const removeFromQueue = usePlayerStore((s) => s.removeFromQueue);
  const reorderQueue = usePlayerStore((s) => s.reorderQueue);
  const shuffleQueue = usePlayerStore((s) => s.shuffleQueue);
  const clearQueue = usePlayerStore((s) => s.clearQueue);
  const createPlaylist = usePlayerStore((s) => s.createPlaylist);
  const addSongsToPlaylist = usePlayerStore((s) => s.addSongsToPlaylist);
  const showToast = useToastStore((s) => s.showToast);

  const [query, setQuery] = useState("");
  const [savingPlaylist, setSavingPlaylist] = useState(false);
  const [playlistName, setPlaylistName] = useState("");
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setSavingPlaylist(false);
      setPlaylistName("");
      setDragIdx(null);
      setDragOverIdx(null);
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        if (savingPlaylist) {
          setSavingPlaylist(false);
          setPlaylistName("");
        } else {
          setOpen(false);
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    const t = setTimeout(() => {
      listRef.current?.querySelector<HTMLElement>('[aria-current="true"]')?.scrollIntoView({
        block: "center",
        behavior: "smooth",
      });
    }, 60);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      clearTimeout(t);
    };
  }, [open, setOpen, savingPlaylist]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return queue.map((song, idx) => ({ song, idx }));
    return queue
      .map((song, idx) => ({ song, idx }))
      .filter(({ song }) =>
        song.name.toLowerCase().includes(q) ||
        song.artists.some((a) => a.name.toLowerCase().includes(q))
      );
  }, [queue, query]);

  const handleSavePlaylist = () => {
    const name = playlistName.trim();
    if (!name || !queue.length) return;
    const created = createPlaylist(name);
    if (!created) return;
    const count = addSongsToPlaylist(created.id, queue);
    setSavingPlaylist(false);
    setPlaylistName("");
    showToast(`已将 ${count} 首歌曲另存为歌单「${created.name}」`, "success");
  };

  if (!open) return null;

  const canReorder = !query.trim();

  return (
    <>
      <div className="fixed inset-0 z-[100] bg-black/35 backdrop-blur-[2px]" onClick={() => setOpen(false)} />
      <aside
        role="region"
        aria-label="播放队列"
        className="fixed top-3 right-3 bottom-[96px] z-[101] w-[348px] max-w-[calc(100vw-24px)] rounded-2xl border border-[var(--border-strong)] bg-[var(--modal-bg)] backdrop-blur-2xl shadow-[var(--shadow-elevated)] flex flex-col overflow-hidden"
      >
        <div className="px-4 py-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold">播放队列</h2>
            <p className="text-[11px] text-[var(--text-muted)] mt-0.5 tabular-nums">共 {queue.length} 首</p>
          </div>
          <div className="flex items-center gap-1">
            {currentSong && queue.length > 1 && (
              <button
                type="button"
                title="定位到当前曲目"
                aria-label="定位到当前曲目"
                onClick={() => {
                  if (query) setQuery("");
                  setTimeout(() => {
                    listRef.current?.querySelector<HTMLElement>('[aria-current="true"]')?.scrollIntoView({
                      block: "center",
                      behavior: "smooth",
                    });
                  }, 30);
                }}
                className="size-8 rounded-lg grid place-items-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
              >
                <LocateFixed className="size-4" />
              </button>
            )}
            {queue.length > 2 && (
              <button
                type="button"
                title="随机打乱队列"
                aria-label="随机打乱队列"
                onClick={() => {
                  shuffleQueue();
                  showToast("已随机打乱当前播放队列", "info");
                }}
                className="size-8 rounded-lg grid place-items-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
              >
                <Shuffle className="size-3.5" />
              </button>
            )}
            {queue.length > 0 && (
              <button
                type="button"
                title="另存为歌单"
                aria-label="另存为歌单"
                onClick={() => {
                  if (savingPlaylist) {
                    setSavingPlaylist(false);
                    setPlaylistName("");
                  } else {
                    setPlaylistName(defaultQueuePlaylistName());
                    setSavingPlaylist(true);
                  }
                }}
                className={`size-8 rounded-lg grid place-items-center cursor-pointer transition-colors ${
                  savingPlaylist
                    ? "text-[var(--accent)] bg-[var(--accent-soft)]"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                }`}
              >
                <ListPlus className="size-4" />
              </button>
            )}
            {queue.length > 1 && (
              <button
                type="button"
                title="清空队列"
                onClick={clearQueue}
                className="size-8 rounded-lg grid place-items-center text-[var(--text-muted)] hover:text-rose-400 hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
              >
                <Trash2 className="size-4" />
              </button>
            )}
            <button
              type="button"
              title="关闭"
              onClick={() => setOpen(false)}
              className="size-8 rounded-lg grid place-items-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>

        {savingPlaylist && (
          <div className="px-3 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] flex items-center gap-1.5">
            <input
              autoFocus
              type="text"
              aria-label="新歌单名称"
              value={playlistName}
              onChange={(e) => setPlaylistName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) handleSavePlaylist();
                if (e.key === "Escape") {
                  e.stopPropagation();
                  setSavingPlaylist(false);
                  setPlaylistName("");
                }
              }}
              placeholder="输入歌单名称…"
              className="flex-1 min-w-0 h-8 px-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs outline-none"
            />
            <button
              type="button"
              aria-label="确认另存为歌单"
              onClick={handleSavePlaylist}
              disabled={!playlistName.trim()}
              className="size-8 rounded-lg grid place-items-center bg-[var(--accent)] text-[var(--accent-fg)] disabled:opacity-40 cursor-pointer shrink-0 transition-opacity"
            >
              <Check className="size-3.5" />
            </button>
            <button
              type="button"
              aria-label="取消另存为歌单"
              onClick={() => {
                setSavingPlaylist(false);
                setPlaylistName("");
              }}
              className="size-8 rounded-lg grid place-items-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer shrink-0 transition-colors"
            >
              <X className="size-3.5" />
            </button>
          </div>
        )}

        <div className="px-3 py-2.5 border-b border-[var(--border-subtle)]">
          <div className="flex items-center gap-2 h-8.5 px-2.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] focus-within:border-[var(--border-strong)] transition-colors">
            <Search className="size-3.5 text-[var(--text-muted)] shrink-0" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="筛选队列…"
              className="flex-1 min-w-0 bg-transparent text-xs outline-none placeholder:text-[var(--text-muted)]"
            />
          </div>
        </div>

        <div ref={listRef} className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
          {filtered.map(({ song, idx }) => {
            const active = !!currentSong && songKey(currentSong) === songKey(song);
            const isDragOver = dragOverIdx === idx && dragIdx !== null && dragIdx !== idx;
            return (
              <div
                key={`${songKey(song)}-${idx}`}
                aria-current={active ? "true" : undefined}
                draggable={canReorder}
                onDragStart={(e) => {
                  if (!canReorder) return;
                  setDragIdx(idx);
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", String(idx));
                }}
                onDragOver={(e) => {
                  if (!canReorder || dragIdx === null) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                  if (dragOverIdx !== idx) setDragOverIdx(idx);
                }}
                onDrop={(e) => {
                  if (!canReorder) return;
                  e.preventDefault();
                  const from = dragIdx ?? Number(e.dataTransfer.getData("text/plain"));
                  if (Number.isInteger(from) && from >= 0 && from < queue.length && from !== idx) {
                    reorderQueue(from, idx);
                  }
                  setDragIdx(null);
                  setDragOverIdx(null);
                }}
                onDragEnd={() => {
                  setDragIdx(null);
                  setDragOverIdx(null);
                }}
                onClick={() => {
                  if (active) togglePlay();
                  else void playSong(song, queue);
                }}
                className={`group flex items-center gap-2 px-2 py-2 rounded-xl cursor-pointer transition-colors ${
                  active ? "bg-[var(--accent-soft)]" : "hover:bg-[var(--bg-hover)]"
                } ${isDragOver ? "ring-1 ring-[var(--accent)] bg-[var(--accent-soft)]/50" : ""} ${
                  dragIdx === idx ? "opacity-55" : ""
                }`}
              >
                {canReorder && (
                  <span
                    aria-hidden="true"
                    className="text-[var(--text-muted)] opacity-25 group-hover:opacity-75 transition-opacity shrink-0 cursor-grab active:cursor-grabbing"
                  >
                    <GripVertical className="size-3.5" />
                  </span>
                )}
                <div className="size-9 rounded-lg overflow-hidden bg-[var(--bg-elevated)] ring-1 ring-[var(--border-subtle)] shrink-0">
                  {song.album?.picUrl ? (
                    <img
                      src={song.platform === "local" ? song.album.picUrl : coverImage(song, 160)}
                      onError={fallbackCover}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full grid place-items-center text-[var(--text-muted)]">
                      <Music2 className="size-3.5 opacity-50" />
                    </div>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className={`text-xs font-medium truncate ${active ? "text-[var(--accent)]" : ""}`}>
                    {song.name}
                  </p>
                  <p className="text-[11px] text-[var(--text-secondary)] truncate">
                    {song.artists.map((a) => a.name).join(" / ")}
                  </p>
                </div>
                {active && isPlaying ? (
                  <span className="flex items-end gap-[2px] h-3 shrink-0 pr-1">
                    <span className="fs-eq-bar" />
                    <span className="fs-eq-bar" />
                    <span className="fs-eq-bar" />
                  </span>
                ) : !active ? (
                  <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 shrink-0">
                    {canReorder && idx > 0 && (
                      <button
                        type="button"
                        title="上移一位"
                        aria-label={`上移 ${song.name}`}
                        onClick={(e) => { e.stopPropagation(); reorderQueue(idx, idx - 1); }}
                        className="size-6 rounded grid place-items-center text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        <ArrowUp className="size-3" />
                      </button>
                    )}
                    {canReorder && idx < queue.length - 1 && (
                      <button
                        type="button"
                        title="下移一位"
                        aria-label={`下移 ${song.name}`}
                        onClick={(e) => { e.stopPropagation(); reorderQueue(idx, idx + 1); }}
                        className="size-6 rounded grid place-items-center text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        <ArrowDown className="size-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label={`移除 ${song.name}`}
                      onClick={(e) => { e.stopPropagation(); removeFromQueue(idx); }}
                      className="size-6 rounded grid place-items-center text-[var(--text-muted)] hover:text-rose-400 cursor-pointer"
                    >
                      <X className="size-3.5" />
                    </button>
                  </div>
                ) : (
                  <Play className="size-3.5 text-[var(--accent)] shrink-0" />
                )}
              </div>
            );
          })}
          {!filtered.length && (
            <p className="text-center text-xs text-[var(--text-muted)] py-12">队列为空</p>
          )}
        </div>
      </aside>
    </>
  );
}
