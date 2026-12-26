import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Music2, Play, RefreshCw, Shuffle, Sparkles } from "lucide-react";
import { usePlayerStore } from "@/lib/store";
import { useToastStore } from "@/lib/toast-store";
import { fetchPlaylistSongs, searchPlatform } from "@/lib/backend";
import { RECOMMEND_PLAYLISTS, STORAGE_KEYS } from "@/lib/constants";
import { mergeSongs, playableSongs } from "@/lib/song-list";
import { shuffle } from "@/lib/roaming";
import { coverImage, fallbackCover } from "@/lib/utils";
import { TrackTable } from "@/components/track-table";
import type { Song } from "@/lib/types";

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

      const favArtist = favorites.length
        ? favorites[(daySeed + batch) % favorites.length]?.artists?.[0]?.name
        : undefined;
      const artistA = favArtist || DAILY_ARTISTS[(daySeed + batch * 3) % DAILY_ARTISTS.length];
      const artistB = DAILY_ARTISTS[(daySeed + batch * 5 + 4) % DAILY_ARTISTS.length];

      const pools = await Promise.all([
        fetchPlaylistSongs(primaryId, force).catch(() => []),
        fetchPlaylistSongs(secondaryId).catch(() => []),
        searchPlatform("migu", artistA, 1, 6).then((r) => r.songs || []).catch(() => []),
        searchPlatform("kugou", artistB, 1, 6).then((r) => r.songs || []).catch(() => []),
        searchPlatform("kuwo", artistA, 1, 5).then((r) => r.songs || []).catch(() => []),
        searchPlatform("qq", artistB, 1, 5).then((r) => r.songs || []).catch(() => []),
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
    <div className="relative h-full flex flex-col min-h-0 px-6 pt-5 pb-2 gap-4 overflow-hidden">
      {hero?.album?.picUrl && (
        <div className="pointer-events-none absolute inset-x-0 top-0 h-56 overflow-hidden fs-hero-glow opacity-[0.13] dark:opacity-[0.20]">
          <img src={coverImage(hero, 160)} onError={fallbackCover} alt="" aria-hidden="true" decoding="async" referrerPolicy="no-referrer" className="w-full h-full object-cover blur-[80px] scale-125 saturate-150 brightness-115 dark:brightness-95" />
        </div>
      )}

      <div className="relative z-10 flex flex-wrap items-center justify-between gap-4 shrink-0 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/85 backdrop-blur-xl p-4 shadow-xs">
        <div className="flex items-center gap-4 min-w-0">
          <div className="size-16 rounded-2xl overflow-hidden bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shrink-0 shadow-md relative">
            {hero?.album?.picUrl ? (
              <img src={coverImage(hero, 160)} onError={fallbackCover} alt="" decoding="async" referrerPolicy="no-referrer" className="w-full h-full object-cover" />
            ) : (
              <div className="w-full h-full grid place-items-center text-[var(--accent)] bg-[var(--accent-soft)]">
                <Music2 className="size-6" />
              </div>
            )}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <h1 className="text-xl font-bold tracking-tight flex items-center gap-1.5">
                每日推荐
                <Sparkles className="size-4 text-[var(--accent)]" />
              </h1>
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] font-medium">
                {dateLabel}
              </span>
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
            onClick={() => {
              if (!visible?.length) return;
              const q = shuffle(visible);
              void playSong(q[0], q, q);
            }}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] hover:border-[var(--border-strong)] active:scale-[0.98] disabled:opacity-35 cursor-pointer transition-all"
          >
            <Shuffle className="size-3.5" />随机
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

      <div className="relative z-10 flex-1 min-h-0 flex flex-col">
        {visible === null ? (
          <div className="flex-1 space-y-2 py-2">
            {Array.from({ length: 8 }, (_, i) => (
              <div key={i} className="h-13 rounded-xl bg-[var(--bg-surface)] animate-pulse" />
            ))}
          </div>
        ) : (
          <TrackTable songs={visible} emptyText="暂时无法加载每日推荐，点击右上角「换一批」重试" />
        )}
      </div>
    </div>
  );
}
