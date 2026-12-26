import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Ban, Heart, Maximize2, Play, Radio, RefreshCw, Shuffle, SkipForward } from "lucide-react";
import { usePlayerStore } from "@/lib/store";
import { useToastStore } from "@/lib/toast-store";
import { playableSongs, songKey } from "@/lib/song-list";
import { buildRoamingPool, getCachedRoamingPool, ROAMING_GENRES, shuffle, type RoamingGenre } from "@/lib/roaming";
import { coverImage, fallbackCover } from "@/lib/utils";
import { TrackTable } from "@/components/track-table";
import type { Song } from "@/lib/types";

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

      <div className={`relative shrink-0 rounded-2xl border border-[var(--border-subtle)] bg-gradient-to-r ${activeGenre?.accent ?? "from-violet-500/20 via-rose-500/10 to-transparent"} bg-[var(--bg-surface)] p-4 flex items-center gap-4 overflow-hidden`}>
        <div className="size-20 rounded-xl overflow-hidden bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shrink-0 shadow-lg">
          {coverTrack?.album?.picUrl ? (
            <img
              src={coverTrack.platform === "local" ? coverTrack.album.picUrl : coverImage(coverTrack, 160)}
              onError={fallbackCover}
              alt=""
              decoding="async"
              referrerPolicy="no-referrer"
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
