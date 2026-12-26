import { useMemo, useState } from "react";
import { Heart, Play, Search, Shuffle, Trash2 } from "lucide-react";
import { usePlayerStore } from "@/lib/store";
import { getPlayCount, songKey } from "@/lib/song-list";
import { durationLabel, libraryView, type Order } from "@/lib/library-tracks";
import { shuffle } from "@/lib/roaming";
import { coverImage, fallbackCover } from "@/lib/utils";
import { TrackTable } from "@/components/track-table";
import { ListeningStatsBanner } from "@/components/listening-stats-banner";

export { DailyView } from "./daily-view";
export { RoamingView } from "./roaming-view";
export { PlaylistView } from "./playlist-view";

const SORT_OPTIONS: { id: Order; label: string }[] = [
  { id: "original", label: "默认顺序" },
  { id: "title", label: "按歌名" },
  { id: "artist", label: "按歌手" },
  { id: "duration", label: "按时长" },
];

export function FavoritesView() {
  const songs = usePlayerStore((s) => s.favoriteSongs);
  const blacklist = usePlayerStore((s) => s.blacklist);
  const playCounts = usePlayerStore((s) => s.playCounts);
  const playSong = usePlayerStore((s) => s.playSong);
  const [query, setQuery] = useState("");
  const [order, setOrder] = useState<Order>("original");

  const { tracks } = useMemo(
    () => libraryView(songs, blacklist, query, "all", order, playCounts),
    [songs, blacklist, query, order, playCounts]
  );
  const dur = useMemo(() => durationLabel(tracks), [tracks]);
  const hero = tracks[0] ?? songs[0];

  return (
    <div className="relative h-full flex flex-col min-h-0 px-6 pt-5 pb-2 gap-4 overflow-hidden">
      {hero?.album?.picUrl && (
        <div className="pointer-events-none absolute inset-x-0 top-0 h-56 overflow-hidden fs-hero-glow opacity-[0.13] dark:opacity-[0.20]">
          <img
            src={hero.platform === "local" ? hero.album.picUrl : coverImage(hero, 160)}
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
          <div className="size-13 rounded-xl overflow-hidden bg-[var(--accent-soft)] border border-[var(--border-subtle)] grid place-items-center shrink-0 shadow-sm">
            {hero?.album?.picUrl ? (
              <img
                src={hero.platform === "local" ? hero.album.picUrl : coverImage(hero, 160)}
                onError={fallbackCover}
                alt=""
                decoding="async"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            ) : (
              <Heart className="size-5 text-[var(--accent)] fill-current" />
            )}
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight">我喜欢的</h1>
            <p className="text-xs text-[var(--text-muted)] mt-0.5 tabular-nums">
              {songs.length} 首收藏{dur ? ` · ${dur}` : ""}
            </p>
          </div>
        </div>
        {songs.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-2 h-9 px-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] focus-within:bg-[var(--bg-elevated)] focus-within:border-[var(--accent)]/60 focus-within:ring-2 focus-within:ring-[var(--accent)]/20 transition-all w-48">
              <Search className="size-3.5 text-[var(--text-muted)] shrink-0" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="筛选收藏…"
                className="flex-1 min-w-0 bg-transparent text-xs outline-none placeholder:text-[var(--text-muted)]"
              />
            </div>
            <select
              aria-label="排序方式"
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
              disabled={!tracks.length}
              onClick={() => tracks.length && void playSong(tracks[0], tracks, tracks)}
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-[var(--accent)] text-[var(--accent-fg)] text-xs font-semibold hover:brightness-105 active:scale-[0.98] disabled:opacity-35 cursor-pointer transition-all shadow-sm"
            >
              <Play className="size-3.5 fill-current" />播放全部
            </button>
            <button
              type="button"
              disabled={!tracks.length}
              onClick={() => {
                if (!tracks.length) return;
                const q = shuffle(tracks);
                void playSong(q[0], q, q);
              }}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] hover:border-[var(--border-strong)] active:scale-[0.98] disabled:opacity-35 cursor-pointer transition-all"
            >
              <Shuffle className="size-3.5" />随机
            </button>
          </div>
        )}
      </div>

      <div className="relative z-10 flex-1 min-h-0 flex flex-col">
        <TrackTable
          songs={tracks}
          emptyText={query.trim() ? "没有匹配的收藏歌曲" : "还没有收藏歌曲，点击曲目右侧心形即可加入"}
        />
      </div>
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
          <div className="inline-flex items-center h-9 p-1 gap-0.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
            <button
              type="button"
              aria-pressed={mode === "recent"}
              onClick={() => setMode("recent")}
              className={`h-7 px-3 rounded-lg text-xs font-medium cursor-pointer transition-all duration-150 ${
                mode === "recent"
                  ? "bg-[var(--accent)] text-[var(--accent-fg)] shadow-xs"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]/70"
              }`}
            >
              最近播放
            </button>
            <button
              type="button"
              aria-pressed={mode === "top"}
              onClick={() => setMode("top")}
              className={`h-7 px-3 rounded-lg text-xs font-medium cursor-pointer transition-all duration-150 ${
                mode === "top"
                  ? "bg-[var(--accent)] text-[var(--accent-fg)] shadow-xs"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]/70"
              }`}
            >
              最常播放
            </button>
          </div>
          {history.length > 0 && (
            <button
              type="button"
              onClick={() => {
                if (window.confirm("清空最近播放记录？累计播放次数会保留。")) clearHistory();
              }}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-secondary)] hover:text-rose-400 hover:bg-rose-500/10 hover:border-rose-500/30 cursor-pointer transition-all"
            >
              <Trash2 className="size-3.5" />清空
            </button>
          )}
        </div>
      </div>
      <ListeningStatsBanner />
      <TrackTable
        songs={mode === "top" ? ranked : history}
        counts={mode === "top" ? counts : undefined}
        emptyText="还没有播放记录"
      />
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
            onClick={() => {
              if (window.confirm("确定清空黑名单吗？")) clearBlacklist();
            }}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-secondary)] hover:text-rose-400 hover:bg-rose-500/10 hover:border-rose-500/30 cursor-pointer transition-all"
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
        <div className="flex-1 overflow-y-auto space-y-1.5">
          {songs.map((song) => (
            <div
              key={songKey(song)}
              className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] transition-colors"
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
                className="h-8 px-3 rounded-lg text-xs font-medium text-rose-400 hover:bg-rose-500/10 cursor-pointer shrink-0 transition-colors"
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
