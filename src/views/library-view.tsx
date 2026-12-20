import { useEffect, useMemo, useState } from "react";
import { Play, Shuffle, Trash2, Radio, RefreshCw, Pencil, Music2 } from "lucide-react";
import { usePlayerStore } from "@/lib/store";
import { useToastStore } from "@/lib/toast-store";
import { fetchPlaylistSongs } from "@/lib/backend";
import { RECOMMEND_PLAYLISTS } from "@/lib/constants";
import { getPlayCount, songKey } from "@/lib/song-list";
import { shuffle } from "@/lib/roaming";
import { coverImage, fallbackCover } from "@/lib/utils";
import { TrackTable } from "@/components/track-table";
import type { Song } from "@/lib/types";

export function FavoritesView() {
  const songs = usePlayerStore((s) => s.favoriteSongs);
  const playSong = usePlayerStore((s) => s.playSong);

  return (
    <div className="h-full flex flex-col min-h-0 px-6 pt-5 pb-2 gap-4">
      <div className="flex items-center justify-between shrink-0">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">我喜欢的</h1>
          <p className="text-xs text-[var(--text-muted)] mt-1 tabular-nums">{songs.length} 首收藏</p>
        </div>
        {songs.length > 0 && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void playSong(songs[0], songs, songs)}
              className="inline-flex items-center gap-1.5 h-8 px-4 rounded-lg bg-[var(--accent)] text-white text-xs font-semibold hover:opacity-90 cursor-pointer"
            >
              <Play className="size-3.5 fill-current" />播放全部
            </button>
            <button
              type="button"
              onClick={() => { const q = shuffle(songs); void playSong(q[0], q, q); }}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-medium hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              <Shuffle className="size-3.5" />随机
            </button>
          </div>
        )}
      </div>
      <TrackTable songs={songs} emptyText="还没有收藏歌曲，点击曲目右侧心形即可加入" />
    </div>
  );
}

export function HistoryView() {
  const history = usePlayerStore((s) => s.playHistory);
  const counts = usePlayerStore((s) => s.playCounts);
  const clearHistory = usePlayerStore((s) => s.clearHistory);
  const [mode, setMode] = useState<"recent" | "top">("recent");

  const ranked = useMemo(
    () => [...history].sort((a, b) => getPlayCount(counts, b) - getPlayCount(counts, a)),
    [history, counts]
  );

  return (
    <div className="h-full flex flex-col min-h-0 px-6 pt-5 pb-2 gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">最近播放</h1>
          <p className="text-xs text-[var(--text-muted)] mt-1 tabular-nums">{history.length} 首记录</p>
        </div>
        <div className="flex items-center gap-2">
          <div className="inline-flex items-center p-1 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
            <button
              type="button"
              onClick={() => setMode("recent")}
              className={`px-3 py-1 rounded-lg text-xs font-medium cursor-pointer ${mode === "recent" ? "bg-[var(--bg-elevated)] text-[var(--text-primary)]" : "text-[var(--text-secondary)]"}`}
            >
              最近播放
            </button>
            <button
              type="button"
              onClick={() => setMode("top")}
              className={`px-3 py-1 rounded-lg text-xs font-medium cursor-pointer ${mode === "top" ? "bg-[var(--bg-elevated)] text-[var(--text-primary)]" : "text-[var(--text-secondary)]"}`}
            >
              最常播放
            </button>
          </div>
          {history.length > 0 && (
            <button
              type="button"
              onClick={() => { if (window.confirm("清空最近播放记录？累计播放次数会保留。")) clearHistory(); }}
              className="inline-flex items-center gap-1 h-8 px-3 rounded-lg text-xs text-[var(--text-secondary)] hover:text-rose-400 hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              <Trash2 className="size-3.5" />清空
            </button>
          )}
        </div>
      </div>
      <TrackTable
        songs={mode === "top" ? ranked : history}
        counts={mode === "top" ? counts : undefined}
        emptyText="还没有播放记录"
      />
    </div>
  );
}

export function DailyView() {
  const [songs, setSongs] = useState<Song[] | null>(null);
  const playSong = usePlayerStore((s) => s.playSong);

  const load = () => {
    setSongs(null);
    const seed = new Date().toISOString().slice(0, 10);
    const idx = seed.split("").reduce((n, ch) => n + ch.charCodeAt(0), 0) % RECOMMEND_PLAYLISTS.length;
    void fetchPlaylistSongs(RECOMMEND_PLAYLISTS[idx])
      .then((list) => setSongs(shuffle(list).slice(0, 30)))
      .catch(() => setSongs([]));
  };

  useEffect(() => { load(); }, []);

  return (
    <div className="h-full flex flex-col min-h-0 px-6 pt-5 pb-2 gap-4">
      <div className="flex items-center justify-between shrink-0">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">每日推荐</h1>
          <p className="text-xs text-[var(--text-secondary)] mt-1">为你精选的今日歌单</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={load}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-medium hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <RefreshCw className="size-3.5" />换一批
          </button>
          <button
            type="button"
            disabled={!songs?.length}
            onClick={() => songs?.length && void playSong(songs[0], songs, songs)}
            className="inline-flex items-center gap-1.5 h-8 px-4 rounded-lg bg-[var(--accent)] text-white text-xs font-semibold hover:opacity-90 disabled:opacity-35 cursor-pointer"
          >
            <Play className="size-3.5 fill-current" />播放全部
          </button>
        </div>
      </div>
      {songs === null ? (
        <div className="flex-1 space-y-2 py-2">
          {Array.from({ length: 7 }, (_, i) => <div key={i} className="h-12 rounded-lg bg-[var(--bg-surface)] animate-pulse" />)}
        </div>
      ) : (
        <TrackTable songs={songs} emptyText="暂时无法加载每日推荐" />
      )}
    </div>
  );
}

export function RoamingView() {
  const favorites = usePlayerStore((s) => s.favoriteSongs);
  const localSongs = usePlayerStore((s) => s.localSongs);
  const playSong = usePlayerStore((s) => s.playSong);
  const [starting, setStarting] = useState(false);

  const startRoaming = async (mode: "mixed" | "library") => {
    setStarting(true);
    try {
      let pool: Song[] = [];
      if (mode === "library") {
        pool = shuffle([...favorites, ...localSongs]);
      } else {
        const hot = await fetchPlaylistSongs(RECOMMEND_PLAYLISTS[0]).catch(() => []);
        pool = shuffle([...hot, ...favorites, ...localSongs]);
      }
      if (pool.length > 0) {
        await playSong(pool[0], pool.slice(0, 60), pool.slice(0, 60));
      }
    } finally {
      setStarting(false);
    }
  };

  return (
    <div className="h-full flex flex-col items-center justify-center px-6 text-center gap-5">
      <div className="size-16 rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)] grid place-items-center">
        <Radio className="size-8" />
      </div>
      <div>
        <h1 className="text-2xl font-bold tracking-tight">漫游电台</h1>
        <p className="text-sm text-[var(--text-secondary)] mt-1.5 max-w-md">
          打乱发现曲库、你的收藏与本地无损曲目，持续不断地为你随机播放。
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-3">
        <button
          type="button"
          disabled={starting}
          onClick={() => void startRoaming("mixed")}
          className="inline-flex items-center gap-2 h-10 px-6 rounded-xl bg-[var(--accent)] text-white text-sm font-semibold hover:opacity-90 disabled:opacity-40 cursor-pointer"
        >
          <Play className="size-4 fill-current" />{starting ? "正在调频…" : "开启全库漫游"}
        </button>
        {(favorites.length > 0 || localSongs.length > 0) && (
          <button
            type="button"
            disabled={starting}
            onClick={() => void startRoaming("library")}
            className="inline-flex items-center gap-2 h-10 px-5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-sm font-medium hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <Shuffle className="size-4" />只播收藏与本地
          </button>
        )}
      </div>
    </div>
  );
}

export function PlaylistView() {
  const playlists = usePlayerStore((s) => s.playlists);
  const activeId = usePlayerStore((s) => s.activePlaylistId);
  const navigate = usePlayerStore((s) => s.navigate);
  const deletePlaylist = usePlayerStore((s) => s.deletePlaylist);
  const renamePlaylist = usePlayerStore((s) => s.renamePlaylist);
  const playSong = usePlayerStore((s) => s.playSong);
  const showToast = useToastStore((s) => s.showToast);

  const [renaming, setRenaming] = useState(false);
  const [nameInput, setNameInput] = useState("");
  const current = playlists.find((p) => p.id === activeId);

  if (current) {
    return (
      <div className="h-full flex flex-col min-h-0 px-6 pt-5 pb-2 gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            {renaming ? (
              <div className="flex items-center gap-2">
                <input
                  autoFocus
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && renamePlaylist(current.id, nameInput)) {
                      setRenaming(false);
                      showToast("已重命名", "success");
                    }
                    if (e.key === "Escape") setRenaming(false);
                  }}
                  className="h-8 px-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm font-semibold outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (renamePlaylist(current.id, nameInput)) {
                      setRenaming(false);
                      showToast("已重命名", "success");
                    }
                  }}
                  className="h-8 px-3 rounded-lg bg-[var(--accent)] text-white text-xs cursor-pointer"
                >
                  保存
                </button>
              </div>
            ) : (
              <h1 className="text-2xl font-bold tracking-tight truncate">{current.name}</h1>
            )}
            <p className="text-xs text-[var(--text-muted)] mt-1 tabular-nums">{current.songs.length} 首歌曲</p>
          </div>

          <div className="flex items-center gap-2">
            {current.songs.length > 0 && (
              <button
                type="button"
                onClick={() => void playSong(current.songs[0], current.songs, current.songs)}
                className="inline-flex items-center gap-1.5 h-8 px-4 rounded-lg bg-[var(--accent)] text-white text-xs font-semibold hover:opacity-90 cursor-pointer"
              >
                <Play className="size-3.5 fill-current" />播放全部
              </button>
            )}
            <button
              type="button"
              onClick={() => { setNameInput(current.name); setRenaming(true); }}
              className="inline-flex items-center gap-1 h-8 px-3 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs hover:bg-[var(--bg-hover)] cursor-pointer"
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
              className="inline-flex items-center gap-1 h-8 px-3 rounded-lg text-xs text-[var(--text-secondary)] hover:text-rose-400 hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              <Trash2 className="size-3.5" />删除
            </button>
          </div>
        </div>

        <TrackTable songs={current.songs} playlistId={current.id} emptyText="歌单还是空的，可在任意列表右键添加歌曲" />
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto px-6 py-5 space-y-5">
      <h1 className="text-2xl font-bold tracking-tight">我的歌单</h1>
      {playlists.length === 0 ? (
        <div className="py-20 text-center text-[var(--text-muted)] text-sm">
          还没有自建歌单，点击左侧栏「+」即可创建
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
          {playlists.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => navigate("playlist", { playlistId: p.id })}
              className="group text-left p-3 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] transition-all cursor-pointer"
            >
              <div className="aspect-square rounded-xl overflow-hidden bg-[var(--bg-elevated)] mb-3">
                {p.songs[0]?.album?.picUrl ? (
                  <img
                    src={p.songs[0].platform === "local" ? p.songs[0].album.picUrl : coverImage(p.songs[0], 240)}
                    onError={fallbackCover}
                    alt=""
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

export function BlacklistView() {
  const songs = usePlayerStore((s) => s.blacklistSongs);
  const removeFromBlacklist = usePlayerStore((s) => s.removeFromBlacklist);
  const clearBlacklist = usePlayerStore((s) => s.clearBlacklist);

  return (
    <div className="h-full flex flex-col min-h-0 px-6 pt-5 pb-2 gap-4">
      <div className="flex items-center justify-between shrink-0">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">黑名单</h1>
          <p className="text-xs text-[var(--text-secondary)] mt-1">黑名单内的曲目不会出现在推荐、搜索和续播中</p>
        </div>
        {songs.length > 0 && (
          <button
            type="button"
            onClick={() => { if (window.confirm("确定清空黑名单吗？")) clearBlacklist(); }}
            className="inline-flex items-center gap-1 h-8 px-3 rounded-lg text-xs text-[var(--text-secondary)] hover:text-rose-400 hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <Trash2 className="size-3.5" />清空全部
          </button>
        )}
      </div>

      {songs.length === 0 ? (
        <div className="flex-1 flex items-center justify-center text-sm text-[var(--text-muted)]">
          黑名单为空
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto space-y-1">
          {songs.map((song) => (
            <div
              key={songKey(song)}
              className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]"
            >
              <div className="min-w-0">
                <p className="text-sm font-medium truncate">{song.name}</p>
                <p className="text-xs text-[var(--text-secondary)] truncate">
                  {song.artists.map((a) => a.name).join(" / ")}
                </p>
              </div>
              <button
                type="button"
                onClick={() => removeFromBlacklist(song)}
                className="h-7 px-3 rounded-lg text-xs text-rose-400 hover:bg-rose-500/10 cursor-pointer shrink-0"
              >
                移出
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
