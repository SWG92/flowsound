import { useMemo, useState } from "react";
import { Link2, Loader2, Music2, Pencil, Play, Search, Trash2 } from "lucide-react";
import { usePlayerStore } from "@/lib/store";
import { useToastStore } from "@/lib/toast-store";
import { fetchPlaylistWithMeta } from "@/lib/backend";
import { durationLabel, libraryView, type Order } from "@/lib/library-tracks";
import { coverImage, fallbackCover } from "@/lib/utils";
import { TrackTable } from "@/components/track-table";

const SORT_OPTIONS: { id: Order; label: string }[] = [
  { id: "original", label: "默认顺序" },
  { id: "title", label: "按歌名" },
  { id: "artist", label: "按歌手" },
  { id: "duration", label: "按时长" },
];

export function PlaylistView() {
  const playlists = usePlayerStore((s) => s.playlists);
  const activeId = usePlayerStore((s) => s.activePlaylistId);
  const blacklist = usePlayerStore((s) => s.blacklist);
  const playCounts = usePlayerStore((s) => s.playCounts);
  const navigate = usePlayerStore((s) => s.navigate);
  const createPlaylist = usePlayerStore((s) => s.createPlaylist);
  const addSongsToPlaylist = usePlayerStore((s) => s.addSongsToPlaylist);
  const deletePlaylist = usePlayerStore((s) => s.deletePlaylist);
  const renamePlaylist = usePlayerStore((s) => s.renamePlaylist);
  const playSong = usePlayerStore((s) => s.playSong);
  const showToast = useToastStore((s) => s.showToast);

  const [renaming, setRenaming] = useState(false);
  const [nameInput, setNameInput] = useState("");
  const [query, setQuery] = useState("");
  const [order, setOrder] = useState<Order>("original");
  const [importOpen, setImportOpen] = useState(false);
  const [importInput, setImportInput] = useState("");
  const [importing, setImporting] = useState(false);

  const current = playlists.find((p) => p.id === activeId);

  const { tracks: filteredTracks } = useMemo(
    () => libraryView(current?.songs ?? [], blacklist, query, "all", order, playCounts),
    [current, blacklist, query, order, playCounts]
  );
  const dur = useMemo(() => durationLabel(filteredTracks), [filteredTracks]);

  const handleImportExternal = async () => {
    const raw = importInput.trim();
    if (!raw) return;
    setImporting(true);
    try {
      const { name, tracks } = await fetchPlaylistWithMeta(raw);
      if (!tracks.length) {
        showToast("该歌单暂无可导入歌曲或未公开", "warning");
        return;
      }
      const existing = usePlayerStore.getState().playlists.find((p) => p.name === name);
      const target =
        existing ??
        createPlaylist(name) ??
        createPlaylist(`${name} (${Date.now().toString().slice(-4)})`);
      if (!target) return;
      const added = addSongsToPlaylist(target.id, tracks);
      setImportOpen(false);
      setImportInput("");
      navigate("playlist", { playlistId: target.id });
      showToast(`已导入「${target.name}」共 ${added} 首歌曲`, "success");
    } catch (e) {
      showToast(e instanceof Error ? e.message : "导入歌单失败，请检查链接或网络", "error");
    } finally {
      setImporting(false);
    }
  };

  if (current) {
    const coverSong = current.songs[0];
    return (
      <div className="relative h-full flex flex-col min-h-0 px-6 pt-5 pb-2 gap-4 overflow-hidden">
        {coverSong?.album?.picUrl && (
          <div className="pointer-events-none absolute inset-x-0 top-0 h-56 overflow-hidden fs-hero-glow opacity-[0.13] dark:opacity-[0.20]">
            <img
              src={coverSong.platform === "local" ? coverSong.album.picUrl : coverImage(coverSong, 160)}
              onError={fallbackCover}
              alt=""
              aria-hidden="true"
              decoding="async"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover blur-[80px] scale-125 saturate-150 brightness-115 dark:brightness-95"
            />
          </div>
        )}

        <div className="relative z-10 flex flex-wrap items-center justify-between gap-3 shrink-0 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/85 backdrop-blur-xl p-4 shadow-xs">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="size-14 rounded-xl overflow-hidden bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shrink-0 shadow-sm">
              {coverSong?.album?.picUrl ? (
                <img
                  src={coverSong.platform === "local" ? coverSong.album.picUrl : coverImage(coverSong, 160)}
                  onError={fallbackCover}
                  alt=""
                  decoding="async"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full grid place-items-center text-[var(--text-muted)]">
                  <Music2 className="size-6 opacity-45" />
                </div>
              )}
            </div>
            <div className="min-w-0">
              {renaming ? (
                <div className="flex items-center gap-2">
                  <input
                    autoFocus
                    value={nameInput}
                    onChange={(e) => setNameInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        if (renamePlaylist(current.id, nameInput)) {
                          setRenaming(false);
                          showToast("已重命名", "success");
                        } else {
                          showToast("歌单名称不能为空或与已有歌单重复", "warning");
                        }
                      }
                      if (e.key === "Escape") setRenaming(false);
                    }}
                    className="h-9 px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--accent)]/60 ring-2 ring-[var(--accent)]/20 text-sm font-semibold outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (renamePlaylist(current.id, nameInput)) {
                        setRenaming(false);
                        showToast("已重命名", "success");
                      } else {
                        showToast("歌单名称不能为空或与已有歌单重复", "warning");
                      }
                    }}
                    className="h-9 px-4 rounded-xl bg-[var(--accent)] text-[var(--accent-fg)] text-xs font-semibold hover:brightness-105 cursor-pointer transition-all"
                  >
                    保存
                  </button>
                </div>
              ) : (
                <h1 className="text-xl font-bold tracking-tight truncate">{current.name}</h1>
              )}
              <p className="text-xs text-[var(--text-muted)] mt-1 tabular-nums">
                {current.songs.length} 首歌曲{dur ? ` · ${dur}` : ""}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {current.songs.length > 0 && (
              <>
                <div className="flex items-center gap-2 h-9 px-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] focus-within:bg-[var(--bg-elevated)] focus-within:border-[var(--accent)]/60 focus-within:ring-2 focus-within:ring-[var(--accent)]/20 transition-all w-44">
                  <Search className="size-3.5 text-[var(--text-muted)] shrink-0" />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="筛选歌单…"
                    className="flex-1 min-w-0 bg-transparent text-xs outline-none placeholder:text-[var(--text-muted)]"
                  />
                </div>
                <select
                  aria-label="歌单排序"
                  value={order}
                  onChange={(e) => setOrder(e.target.value as Order)}
                  className="h-9 px-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] outline-none cursor-pointer transition-colors"
                >
                  {SORT_OPTIONS.map((o) => (
                    <option key={o.id} value={o.id} className="bg-[var(--bg-elevated)] text-[var(--text-primary)]">
                      {o.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!filteredTracks.length}
                  onClick={() =>
                    filteredTracks.length && void playSong(filteredTracks[0], filteredTracks, filteredTracks)
                  }
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-[var(--accent)] text-[var(--accent-fg)] text-xs font-semibold hover:brightness-105 active:scale-[0.98] disabled:opacity-35 cursor-pointer transition-all shadow-sm"
                >
                  <Play className="size-3.5 fill-current" />播放全部
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => {
                setNameInput(current.name);
                setRenaming(true);
              }}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] hover:border-[var(--border-strong)] cursor-pointer transition-all"
            >
              <Pencil className="size-3" />重命名
            </button>
            <button
              type="button"
              onClick={() => {
                if (window.confirm(`确定删除歌单「${current.name}」吗？`)) {
                  deletePlaylist(current.id);
                  navigate("playlist", { playlistId: null });
                }
              }}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-secondary)] hover:text-rose-400 hover:bg-rose-500/10 hover:border-rose-500/30 cursor-pointer transition-all"
            >
              <Trash2 className="size-3.5" />删除
            </button>
          </div>
        </div>

        <div className="relative z-10 flex-1 min-h-0 flex flex-col">
          <TrackTable
            songs={filteredTracks}
            playlistId={current.id}
            emptyText={query.trim() ? "没有匹配的歌单歌曲" : "歌单还是空的，可在任意列表右键添加歌曲"}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto px-6 py-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">我的歌单</h1>
          <p className="text-xs text-[var(--text-secondary)] mt-0.5">
            支持本机自建或粘贴网易云公开歌单链接一键导入
          </p>
        </div>
        <button
          type="button"
          onClick={() => setImportOpen((v) => !v)}
          className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-[var(--accent)] text-[var(--accent-fg)] text-xs font-semibold hover:brightness-105 active:scale-[0.98] cursor-pointer transition-all shadow-sm"
        >
          <Link2 className="size-3.5" />导入网易云歌单
        </button>
      </div>

      {importOpen && (
        <div className="rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-4 flex flex-wrap items-center gap-2.5">
          <input
            autoFocus
            type="text"
            value={importInput}
            onChange={(e) => setImportInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) void handleImportExternal();
              if (e.key === "Escape") setImportOpen(false);
            }}
            placeholder="粘贴网易云公开歌单链接或数字 ID（如 3778678）…"
            className="flex-1 min-w-[240px] h-9 px-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs outline-none focus:border-[var(--accent)]/60 focus:ring-2 focus:ring-[var(--accent)]/20 transition-all"
          />
          <button
            type="button"
            disabled={importing || !importInput.trim()}
            onClick={() => void handleImportExternal()}
            className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-[var(--accent)] text-[var(--accent-fg)] text-xs font-semibold hover:brightness-105 active:scale-[0.98] disabled:opacity-40 cursor-pointer transition-all shadow-sm"
          >
            {importing && <Loader2 className="size-3.5 animate-spin" />}
            {importing ? "导入中…" : "确认导入"}
          </button>
          <button
            type="button"
            onClick={() => setImportOpen(false)}
            className="h-9 px-3.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
          >
            取消
          </button>
        </div>
      )}

      {playlists.length === 0 ? (
        <div className="py-20 text-center text-[var(--text-muted)] text-sm">
          还没有自建歌单，点击左侧栏「+」新建或点击右上角一键导入外部歌单
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
          {playlists.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => navigate("playlist", { playlistId: p.id })}
              className="group text-left p-3 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] transition-all cursor-pointer shadow-2xs"
            >
              <div className="aspect-square rounded-xl overflow-hidden bg-[var(--bg-elevated)] mb-3">
                {p.songs[0]?.album?.picUrl ? (
                  <img
                    src={p.songs[0].platform === "local" ? p.songs[0].album.picUrl : coverImage(p.songs[0], 320)}
                    onError={fallbackCover}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                  />
                ) : (
                  <div className="w-full h-full grid place-items-center text-[var(--text-muted)]">
                    <Music2 className="size-8 opacity-35" />
                  </div>
                )}
              </div>
              <p className="text-sm font-semibold truncate">{p.name}</p>
              <p className="text-xs text-[var(--text-muted)] mt-0.5 tabular-nums">{p.songs.length} 首</p>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
