import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Play, Shuffle, Trash2, Radio, RefreshCw, Pencil, Music2, Heart, SkipForward, Ban, Maximize2, Search, Link2, Loader2 } from "lucide-react";
import { usePlayerStore } from "@/lib/store";
import { useToastStore } from "@/lib/toast-store";
import { fetchPlaylistSongs, fetchPlaylistWithMeta, searchPlatform } from "@/lib/backend";
import { RECOMMEND_PLAYLISTS, STORAGE_KEYS } from "@/lib/constants";
import { getPlayCount, mergeSongs, playableSongs, songKey } from "@/lib/song-list";
import { durationLabel, libraryView, type Order } from "@/lib/library-tracks";
import { buildRoamingPool, getCachedRoamingPool, ROAMING_GENRES, shuffle, type RoamingGenre } from "@/lib/roaming";
import { coverImage, fallbackCover } from "@/lib/utils";
import { TrackTable } from "@/components/track-table";
import type { Song } from "@/lib/types";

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

  return (
    <div className="h-full flex flex-col min-h-0 px-6 pt-5 pb-2 gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">我喜欢的</h1>
          <p className="text-xs text-[var(--text-muted)] mt-1 tabular-nums">
            {songs.length} 首收藏{dur ? ` · ${dur}` : ""}
          </p>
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
                <option key={o.id} value={o.id} className="bg-[var(--bg-elevated)] text-[var(--text-primary)]">{o.label}</option>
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
              onClick={() => { if (!tracks.length) return; const q = shuffle(tracks); void playSong(q[0], q, q); }}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] hover:border-[var(--border-strong)] active:scale-[0.98] disabled:opacity-35 cursor-pointer transition-all"
            >
              <Shuffle className="size-3.5" />随机
            </button>
          </div>
        )}
      </div>
      <TrackTable
        songs={tracks}
        emptyText={query.trim() ? "没有匹配的收藏歌曲" : "还没有收藏歌曲，点击曲目右侧心形即可加入"}
      />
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
                mode === "recent" ? "bg-[var(--accent)] text-[var(--accent-fg)] shadow-xs" : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]/70"
              }`}
            >
              最近播放
            </button>
            <button
              type="button"
              aria-pressed={mode === "top"}
              onClick={() => setMode("top")}
              className={`h-7 px-3 rounded-lg text-xs font-medium cursor-pointer transition-all duration-150 ${
                mode === "top" ? "bg-[var(--accent)] text-[var(--accent-fg)] shadow-xs" : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]/70"
              }`}
            >
              最常播放
            </button>
          </div>
          {history.length > 0 && (
            <button
              type="button"
              onClick={() => { if (window.confirm("清空最近播放记录？累计播放次数会保留。")) clearHistory(); }}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-secondary)] hover:text-rose-400 hover:bg-rose-500/10 hover:border-rose-500/30 cursor-pointer transition-all"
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

const DAILY_ARTISTS = [
  "周杰伦", "邓紫棋", "林俊杰", "孙燕姿", "陈奕迅",
  "薛之谦", "毛不易", "告五人", "五月天", "李荣浩",
  "许嵩", "张韶涵", "Taylor Swift", "陶喆", "方大同",
];

function todayKey(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function readDailyCache(): Song[] | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.dailyRecommend);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { date?: string; songs?: Song[] };
    if (parsed?.date === todayKey() && Array.isArray(parsed.songs) && parsed.songs.length > 0) {
      return parsed.songs;
    }
  } catch { /* ignore */ }
  return null;
}

function writeDailyCache(songs: Song[]) {
  try {
    localStorage.setItem(STORAGE_KEYS.dailyRecommend, JSON.stringify({ date: todayKey(), songs }));
  } catch { /* ignore */ }
}

export function DailyView() {
  const [songs, setSongs] = useState<Song[] | null>(() => readDailyCache());
  const [refreshing, setRefreshing] = useState(false);
  const playSong = usePlayerStore((s) => s.playSong);
  const blacklist = usePlayerStore((s) => s.blacklist);
  const favorites = usePlayerStore((s) => s.favoriteSongs);
  const showToast = useToastStore((s) => s.showToast);
  const batchRef = useRef(0);

  const load = useCallback(async (force = false) => {
    if (!force) {
      const cached = readDailyCache();
      if (cached && playableSongs(cached, blacklist).length > 0) {
        setSongs(cached);
        return;
      }
    }
    setRefreshing(true);
    setSongs((prev) => prev ?? null);

    try {
      const batch = ++batchRef.current;
      const daySeed = todayKey().split("").reduce((n, ch) => n + ch.charCodeAt(0), 0);
      const start = (daySeed + batch * 2) % RECOMMEND_PLAYLISTS.length;
      const primaryId = RECOMMEND_PLAYLISTS[start];
      const secondaryId = RECOMMEND_PLAYLISTS[(start + 1) % RECOMMEND_PLAYLISTS.length];
      const fallbackId = RECOMMEND_PLAYLISTS[0];

      // 融入收藏歌手口味 + 轮换热门歌手跨平台推荐
      const favArtist = favorites.length
        ? favorites[(daySeed + batch) % favorites.length]?.artists?.[0]?.name
        : undefined;
      const artistA = favArtist || DAILY_ARTISTS[(daySeed + batch * 3) % DAILY_ARTISTS.length];
      const artistB = DAILY_ARTISTS[(daySeed + batch * 5 + 4) % DAILY_ARTISTS.length];

      const pools = await Promise.all([
        fetchPlaylistSongs(primaryId, force).catch(() => []),
        fetchPlaylistSongs(secondaryId).catch(() => []),
        searchPlatform("qq", artistA, 1, 6).then((r) => r.songs || []).catch(() => []),
        searchPlatform("kugou", artistB, 1, 6).then((r) => r.songs || []).catch(() => []),
      ]);

      let merged = shuffle(playableSongs(mergeSongs(...pools), blacklist)).slice(0, 30);
      if (merged.length === 0) {
        const rescue = await fetchPlaylistSongs(fallbackId, true).catch(() => []);
        merged = shuffle(playableSongs(rescue, blacklist)).slice(0, 30);
      }

      if (merged.length > 0) {
        setSongs(merged);
        writeDailyCache(merged);
      } else {
        setSongs([]);
        showToast("推荐歌单拉取失败，请检查网络后重试", "warning");
      }
    } finally {
      setRefreshing(false);
    }
  }, [blacklist, favorites, showToast]);

  useEffect(() => {
    if (!songs) void load(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const visible = useMemo(() => (songs ? playableSongs(songs, blacklist) : songs), [songs, blacklist]);
  const hero = visible?.[0];
  const dateLabel = new Date().toLocaleDateString("zh-CN", { month: "long", day: "numeric", weekday: "short" });

  return (
    <div className="h-full flex flex-col min-h-0 px-6 pt-5 pb-2 gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-4 min-w-0">
          <div className="size-16 rounded-2xl overflow-hidden bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shrink-0 shadow-md relative">
            {hero?.album?.picUrl ? (
              <img src={coverImage(hero, 200)} onError={fallbackCover} alt="" className="w-full h-full object-cover" />
            ) : (
              <div className="w-full h-full grid place-items-center text-[var(--accent)] bg-[var(--accent-soft)]">
                <Music2 className="size-6" />
              </div>
            )}
          </div>
          <div className="min-w-0">
            <div className="flex items-baseline gap-2.5">
              <h1 className="text-2xl font-bold tracking-tight">每日推荐</h1>
              <span className="text-xs text-[var(--text-muted)]">{dateLabel}</span>
            </div>
            <p className="text-xs text-[var(--text-secondary)] mt-1 truncate">
              根据全网热榜、跨平台精选与你的收藏口味每日动态生成 · 共 {visible?.length ?? 0} 首
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void load(true)}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] hover:border-[var(--border-strong)] active:scale-[0.98] disabled:opacity-45 cursor-pointer transition-all"
          >
            <RefreshCw className={`size-3.5 ${refreshing ? "animate-spin" : ""}`} />换一批
          </button>
          <button
            type="button"
            disabled={!visible?.length}
            onClick={() => visible?.length && void playSong(visible[0], visible, visible)}
            className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-[var(--accent)] text-[var(--accent-fg)] text-xs font-semibold hover:brightness-105 active:scale-[0.98] disabled:opacity-35 cursor-pointer transition-all shadow-sm"
          >
            <Play className="size-3.5 fill-current" />播放全部
          </button>
        </div>
      </div>
      {visible === null ? (
        <div className="flex-1 space-y-2 py-2">
          {Array.from({ length: 8 }, (_, i) => <div key={i} className="h-13 rounded-xl bg-[var(--bg-surface)] animate-pulse" />)}
        </div>
      ) : (
        <TrackTable songs={visible} emptyText="暂时无法加载每日推荐，点击右上角「换一批」重试" />
      )}
    </div>
  );
}

const ROAMING_KEY = "flowsound_roaming_genre";

export function RoamingView() {
  const favorites = usePlayerStore((s) => s.favoriteSongs);
  const localSongs = usePlayerStore((s) => s.localSongs);
  const blacklist = usePlayerStore((s) => s.blacklist);
  const currentSong = usePlayerStore((s) => s.currentSong);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const playSong = usePlayerStore((s) => s.playSong);
  const nextSong = usePlayerStore((s) => s.nextSong);
  const toggleFavorite = usePlayerStore((s) => s.toggleFavorite);
  const addToBlacklist = usePlayerStore((s) => s.addToBlacklist);
  const setShowFullPlayer = usePlayerStore((s) => s.setShowFullPlayer);
  const favoriteKeys = usePlayerStore((s) => s.favoriteKeys);
  const showToast = useToastStore((s) => s.showToast);

  const [genreId, setGenreId] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(ROAMING_KEY);
      if (saved && (saved === "library" || ROAMING_GENRES.some((g) => g.id === saved))) return saved;
    } catch { /* ignore */ }
    return ROAMING_GENRES[0].id;
  });

  const activeGenre: RoamingGenre | null = useMemo(
    () => ROAMING_GENRES.find((g) => g.id === genreId) ?? null,
    [genreId]
  );

  const [pool, setPool] = useState<Song[] | null>(() =>
    genreId === "library" ? shuffle([...favorites, ...localSongs]) : (getCachedRoamingPool(genreId) ?? null)
  );
  const [loading, setLoading] = useState(false);
  const reqRef = useRef(0);

  const loadGenre = useCallback(async (id: string, force = false) => {
    const reqId = ++reqRef.current;
    if (id === "library") {
      setLoading(false);
      setPool(shuffle(playableSongs([...favorites, ...localSongs], blacklist)));
      return;
    }
    const target = ROAMING_GENRES.find((g) => g.id === id) ?? ROAMING_GENRES[0];
    const cached = !force ? getCachedRoamingPool(target.id) : undefined;
    if (cached && cached.length > 0) {
      setPool(cached);
      setLoading(false);
      return;
    }
    setLoading(true);
    setPool(null);
    const list = await buildRoamingPool(target, force);
    if (reqId !== reqRef.current) return;
    setPool(list);
    setLoading(false);
    if (list.length === 0) {
      showToast("当前频道暂不可用，请换个流派重试", "warning");
    }
  }, [favorites, localSongs, blacklist, showToast]);

  useEffect(() => {
    void loadGenre(genreId, false);
  }, [genreId, loadGenre]);

  const selectGenre = (id: string) => {
    setGenreId(id);
    try { localStorage.setItem(ROAMING_KEY, id); } catch { /* ignore */ }
  };

  const visiblePool = useMemo(() => (pool ? playableSongs(pool, blacklist) : pool), [pool, blacklist]);
  const coverTrack = currentSong && visiblePool?.some((s) => songKey(s) === songKey(currentSong))
    ? currentSong
    : visiblePool?.[0];
  const curFav = currentSong ? favoriteKeys.includes(songKey(currentSong)) : false;

  const startRoaming = (doShuffle = false) => {
    if (!visiblePool?.length) return;
    const queue = doShuffle ? shuffle(visiblePool) : visiblePool;
    void playSong(queue[0], queue, queue);
  };

  return (
    <div className="h-full flex flex-col min-h-0 px-6 pt-5 pb-2 gap-4">
      {/* 顶部标题 + 流派胶囊矩阵 */}
      <div className="shrink-0 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
              漫游电台
              <Radio className="size-5 text-[var(--accent)]" />
            </h1>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              选一个流派频道，持续不断地为你精选好歌
            </p>
          </div>
          {currentSong && (
            <div className="flex items-center gap-1.5 h-9 px-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs">
              <span className={`size-1.5 rounded-full ${isPlaying ? "bg-emerald-400 animate-pulse" : "bg-[var(--text-muted)]"}`} />
              <span className="max-w-[140px] truncate font-medium">{currentSong.name}</span>
              <button
                type="button"
                title={curFav ? "取消喜欢" : "喜欢这首"}
                onClick={() => toggleFavorite(currentSong)}
                className={`size-7 rounded-lg grid place-items-center hover:bg-[var(--bg-hover)] transition-colors cursor-pointer ${curFav ? "text-rose-400" : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"}`}
              >
                <Heart className={`size-3.5 ${curFav ? "fill-current" : ""}`} />
              </button>
              <button
                type="button"
                title="不喜欢并切下一首"
                onClick={() => {
                  addToBlacklist(currentSong);
                  showToast("已拉黑并切至下一首", "info");
                  nextSong(false);
                }}
                className="size-7 rounded-lg grid place-items-center text-[var(--text-muted)] hover:text-rose-400 hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
              >
                <Ban className="size-3.5" />
              </button>
              <button
                type="button"
                title="下一首"
                onClick={() => nextSong(false)}
                className="size-7 rounded-lg grid place-items-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
              >
                <SkipForward className="size-3.5" />
              </button>
              <button
                type="button"
                title="沉浸全屏歌词"
                onClick={() => setShowFullPlayer(true)}
                className="size-7 rounded-lg grid place-items-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
              >
                <Maximize2 className="size-3.5" />
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {ROAMING_GENRES.map((g) => (
            <button
              key={g.id}
              type="button"
              aria-pressed={genreId === g.id}
              onClick={() => selectGenre(g.id)}
              className={`px-3 py-1.5 rounded-full text-xs font-medium transition-all cursor-pointer border ${
                genreId === g.id
                  ? "bg-[var(--accent)] text-[var(--accent-fg)] border-transparent shadow-sm"
                  : "bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)]"
              }`}
            >
              {g.label}
            </button>
          ))}
          {(favorites.length > 0 || localSongs.length > 0) && (
            <button
              type="button"
              aria-pressed={genreId === "library"}
              onClick={() => selectGenre("library")}
              className={`px-3 py-1.5 rounded-full text-xs font-medium transition-all cursor-pointer border ${
                genreId === "library"
                  ? "bg-[var(--accent)] text-[var(--accent-fg)] border-transparent shadow-sm"
                  : "bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)]"
              }`}
            >
              收藏与本地
            </button>
          )}
        </div>
      </div>

      {/* 沉浸 FM 频道 Hero 卡片 */}
      <div className={`relative shrink-0 rounded-2xl border border-[var(--border-subtle)] bg-gradient-to-r ${activeGenre?.accent ?? "from-violet-500/20 via-rose-500/10 to-transparent"} bg-[var(--bg-surface)] p-4 flex items-center gap-4 overflow-hidden`}>
        <div className="size-20 rounded-xl overflow-hidden bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shrink-0 shadow-lg">
          {coverTrack?.album?.picUrl ? (
            <img
              src={coverTrack.platform === "local" ? coverTrack.album.picUrl : coverImage(coverTrack, 240)}
              onError={fallbackCover}
              alt=""
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="w-full h-full grid place-items-center text-[var(--accent)]">
              <Radio className="size-7 opacity-70" />
            </div>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2.5">
            <h2 className="text-lg font-bold tracking-tight">
              {activeGenre ? `${activeGenre.label} FM` : "私人收藏与本地 FM"}
            </h2>
            <span className="text-xs text-[var(--text-muted)] tabular-nums">
              {loading ? "调频中…" : `${visiblePool?.length ?? 0} 首曲池`}
            </span>
          </div>
          <p className="text-xs text-[var(--text-secondary)] mt-1 truncate">
            {activeGenre ? activeGenre.desc : "打乱你的红心收藏与本地无损曲目，循环漫游"}
          </p>
          <div className="flex flex-wrap items-center gap-2 mt-3">
            <button
              type="button"
              disabled={!visiblePool?.length || loading}
              onClick={() => startRoaming(false)}
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-[var(--accent)] text-[var(--accent-fg)] text-xs font-semibold hover:brightness-105 active:scale-[0.98] disabled:opacity-35 cursor-pointer transition-all shadow-sm"
            >
              <Play className="size-3.5 fill-current" />开始漫游
            </button>
            <button
              type="button"
              disabled={!visiblePool?.length || loading}
              onClick={() => startRoaming(true)}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-[var(--bg-elevated)]/90 border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] hover:border-[var(--border-strong)] active:scale-[0.98] disabled:opacity-35 cursor-pointer transition-all"
            >
              <Shuffle className="size-3.5" />洗牌直播
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadGenre(genreId, true)}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-[var(--bg-elevated)]/90 border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] hover:border-[var(--border-strong)] active:scale-[0.98] disabled:opacity-35 cursor-pointer transition-all"
            >
              <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />换一批
            </button>
          </div>
        </div>
      </div>

      {/* 流派实时曲池列表 */}
      {visiblePool === null || loading ? (
        <div className="flex-1 space-y-2 py-1 overflow-hidden">
          {Array.from({ length: 7 }, (_, i) => (
            <div key={i} className="h-13 rounded-xl bg-[var(--bg-surface)] animate-pulse" />
          ))}
        </div>
      ) : (
        <TrackTable
          songs={visiblePool}
          showSource
          emptyText="当前频道暂无可播放曲目，试试切换其他流派"
        />
      )}
    </div>
  );
}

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
      const target = existing ?? createPlaylist(name) ?? createPlaylist(`${name} (${Date.now().toString().slice(-4)})`);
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
              <h1 className="text-2xl font-bold tracking-tight truncate">{current.name}</h1>
            )}
            <p className="text-xs text-[var(--text-muted)] mt-1 tabular-nums">
              {current.songs.length} 首歌曲{dur ? ` · ${dur}` : ""}
            </p>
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
                    <option key={o.id} value={o.id} className="bg-[var(--bg-elevated)] text-[var(--text-primary)]">{o.label}</option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!filteredTracks.length}
                  onClick={() => filteredTracks.length && void playSong(filteredTracks[0], filteredTracks, filteredTracks)}
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-[var(--accent)] text-[var(--accent-fg)] text-xs font-semibold hover:brightness-105 active:scale-[0.98] disabled:opacity-35 cursor-pointer transition-all shadow-sm"
                >
                  <Play className="size-3.5 fill-current" />播放全部
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => { setNameInput(current.name); setRenaming(true); }}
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

        <TrackTable
          songs={filteredTracks}
          playlistId={current.id}
          emptyText={query.trim() ? "没有匹配的歌单歌曲" : "歌单还是空的，可在任意列表右键添加歌曲"}
        />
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
