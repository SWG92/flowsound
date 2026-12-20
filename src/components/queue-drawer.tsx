import { useEffect, useMemo, useRef, useState } from "react";
import { X, Trash2, Search, Play, Music2, ArrowUp } from "lucide-react";
import { usePlayerStore } from "@/lib/store";
import { songKey } from "@/lib/song-list";
import { coverImage, fallbackCover } from "@/lib/utils";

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
  const clearQueue = usePlayerStore((s) => s.clearQueue);

  const [query, setQuery] = useState("");
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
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
  }, [open, setOpen]);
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

  if (!open) return null;

  return (
    <>
      <div className="fixed inset-0 z-[100] bg-black/35" onClick={() => setOpen(false)} />
      <aside
        role="region"
        aria-label="播放队列"
        className="fixed top-3 right-3 bottom-[88px] z-[101] w-[340px] max-w-[calc(100vw-24px)] rounded-2xl border border-[var(--border-strong)] bg-[var(--modal-bg)] backdrop-blur-2xl shadow-2xl flex flex-col overflow-hidden"
      >
        <div className="px-4 py-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold">播放队列</h2>
            <p className="text-[11px] text-[var(--text-muted)] mt-0.5">共 {queue.length} 首</p>
          </div>
          <div className="flex items-center gap-1">
            {queue.length > 1 && (
              <button
                type="button"
                title="清空队列"
                onClick={clearQueue}
                className="size-7 rounded-md grid place-items-center text-[var(--text-muted)] hover:text-rose-400 hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <Trash2 className="size-3.5" />
              </button>
            )}
            <button
              type="button"
              title="关闭"
              onClick={() => setOpen(false)}
              className="size-7 rounded-md grid place-items-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>

        <div className="px-3 py-2 border-b border-[var(--border-subtle)]">
          <div className="flex items-center gap-2 h-8 px-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
            <Search className="size-3.5 text-[var(--text-muted)]" />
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
            return (
              <div
                key={`${songKey(song)}-${idx}`}
                aria-current={active ? "true" : undefined}
                onClick={() => {
                  if (active) togglePlay();
                  else void playSong(song, queue);
                }}
                className={`group flex items-center gap-2.5 px-2.5 py-2 rounded-lg cursor-pointer transition-colors ${
                  active ? "bg-[var(--accent-soft)]" : "hover:bg-[var(--bg-hover)]"
                }`}
              >
                <div className="size-9 rounded-md overflow-hidden bg-[var(--bg-elevated)] shrink-0">
                  {song.album?.picUrl ? (
                    <img
                      src={song.platform === "local" ? song.album.picUrl : coverImage(song, 80)}
                      onError={fallbackCover}
                      alt=""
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
                  <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 shrink-0">
                    {!query.trim() && idx > 0 && (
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
