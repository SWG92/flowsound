import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Play, RotateCw, Search, Shuffle } from "lucide-react";
import { usePlayerStore } from "@/lib/store";
import { searchPlatform } from "@/lib/backend";
import { mergeSongs, playableSongs } from "@/lib/song-list";
import { shuffle } from "@/lib/roaming";
import { PLATFORMS } from "@/lib/platforms/types";
import { TrackTable } from "@/components/track-table";
import type { MusicPlatform, Song } from "@/lib/types";

type Tab = "all" | "netease" | "migu" | "kugou" | "kuwo" | "qq" | "bilibili" | "local";
const ONLINE: MusicPlatform[] = ["netease", "migu", "kugou", "kuwo", "qq", "bilibili"];
const PAGE_LIMIT = 25;

export function SearchView() {
  const query = usePlayerStore((s) => s.searchQuery);
  const localSongs = usePlayerStore((s) => s.localSongs);
  const playSong = usePlayerStore((s) => s.playSong);
  const blacklist = usePlayerStore((s) => s.blacklist);
  const hasQqCookie = usePlayerStore((s) => !!s.sourcesConfig.qqCookie.trim());

  const [tab, setTab] = useState<Tab>("all");
  const [byPlatform, setByPlatform] = useState<Record<string, Song[]>>({});
  const [pages, setPages] = useState<Partial<Record<MusicPlatform, number>>>({});
  const [hasMore, setHasMore] = useState<Partial<Record<MusicPlatform, boolean>>>({});
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [failed, setFailed] = useState<MusicPlatform[]>([]);
  const reqGenRef = useRef(0);

  useEffect(() => {
    const q = query.trim();
    const gen = ++reqGenRef.current;
    if (!q) {
      setByPlatform({});
      setPages({});
      setHasMore({});
      setFailed([]);
      setLoading(false);
      setLoadingMore(false);
      setRetrying(false);
      return;
    }
    setLoading(true);
    setLoadingMore(false);
    setRetrying(false);
    setByPlatform({});
    setPages({});
    setHasMore({});
    setFailed([]);

    let remaining = ONLINE.length;
    for (const p of ONLINE) {
      void searchPlatform(p, q, 1, PAGE_LIMIT)
        .then((res) => {
          if (reqGenRef.current !== gen) return;
          setByPlatform((prev) => ({ ...prev, [p]: res.songs || [] }));
          setPages((prev) => ({ ...prev, [p]: 1 }));
          setHasMore((prev) => ({ ...prev, [p]: !!res.hasMore }));
        })
        .catch(() => {
          if (reqGenRef.current !== gen) return;
          setFailed((prev) => (prev.includes(p) ? prev : [...prev, p]));
        })
        .finally(() => {
          if (reqGenRef.current !== gen) return;
          if (--remaining <= 0) setLoading(false);
        });
    }
  }, [query]);

  const retryFailed = useCallback(async () => {
    const q = query.trim();
    if (!q || !failed.length || retrying) return;
    const gen = reqGenRef.current;
    const targets = [...failed];
    setRetrying(true);
    setFailed([]);

    await Promise.all(
      targets.map((p) =>
        searchPlatform(p, q, 1, PAGE_LIMIT)
          .then((res) => {
            if (reqGenRef.current !== gen) return;
            setByPlatform((prev) => ({
              ...prev,
              [p]: mergeSongs(prev[p] ?? [], res.songs || []),
            }));
            setPages((prev) => ({ ...prev, [p]: 1 }));
            setHasMore((prev) => ({ ...prev, [p]: !!res.hasMore }));
          })
          .catch(() => {
            if (reqGenRef.current !== gen) return;
            setFailed((prev) => (prev.includes(p) ? prev : [...prev, p]));
          })
      )
    );
    if (reqGenRef.current === gen) setRetrying(false);
  }, [query, failed, retrying]);

  const loadMore = useCallback(async () => {
    const q = query.trim();
    if (!q || loading || loadingMore || tab === "local") return;
    const targets =
      tab === "all"
        ? ONLINE.filter((p) => hasMore[p])
        : hasMore[tab]
          ? [tab]
          : [];
    if (!targets.length) return;
    const gen = reqGenRef.current;
    setLoadingMore(true);

    await Promise.all(
      targets.map((p) => {
        const nextPage = (pages[p] ?? 1) + 1;
        return searchPlatform(p, q, nextPage, PAGE_LIMIT)
          .then((res) => {
            if (reqGenRef.current !== gen) return;
            setByPlatform((prev) => ({
              ...prev,
              [p]: mergeSongs(prev[p] ?? [], res.songs || []),
            }));
            setPages((prev) => ({ ...prev, [p]: nextPage }));
            setHasMore((prev) => ({ ...prev, [p]: !!res.hasMore }));
          })
          .catch(() => {
            if (reqGenRef.current !== gen) return;
            setFailed((prev) => (prev.includes(p) ? prev : [...prev, p]));
          });
      })
    );
    if (reqGenRef.current === gen) setLoadingMore(false);
  }, [query, loading, loadingMore, tab, hasMore, pages]);

  const localHits = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return localSongs.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.artists.some((a) => a.name.toLowerCase().includes(q)) ||
        s.album.name.toLowerCase().includes(q)
    );
  }, [localSongs, query]);

  const allMerged = useMemo(
    () =>
      hasQqCookie
        ? mergeSongs(
            localHits,
            byPlatform.netease ?? [],
            byPlatform.qq ?? [],
            byPlatform.migu ?? [],
            byPlatform.kugou ?? [],
            byPlatform.kuwo ?? [],
            byPlatform.bilibili ?? []
          )
        : mergeSongs(
            localHits,
            byPlatform.netease ?? [],
            byPlatform.migu ?? [],
            byPlatform.kugou ?? [],
            byPlatform.kuwo ?? [],
            byPlatform.qq ?? [],
            byPlatform.bilibili ?? []
          ),
    [localHits, byPlatform, hasQqCookie]
  );

  useEffect(() => {
    if (tab === "local" && localHits.length === 0) setTab("all");
  }, [tab, localHits.length]);

  const displayed = useMemo(() => {
    if (tab === "local") return localHits;
    if (tab === "all") return allMerged;
    return byPlatform[tab] ?? [];
  }, [tab, byPlatform, localHits, allMerged]);

  const playableDisplayed = useMemo(
    () => playableSongs(displayed, blacklist),
    [displayed, blacklist]
  );

  const canLoadMore =
    tab === "all"
      ? ONLINE.some((p) => !!hasMore[p])
      : tab !== "local" && !!hasMore[tab];

  const handlePlayAll = (doShuffle: boolean) => {
    if (!playableDisplayed.length) return;
    const queue = doShuffle ? shuffle(playableDisplayed) : playableDisplayed;
    void playSong(queue[0], queue, queue);
  };

  const tabs: { id: Tab; label: string; count: number }[] = [
    { id: "all", label: "全部", count: allMerged.length },
    { id: "netease", label: "网易云", count: (byPlatform.netease ?? []).length },
    { id: "migu", label: "咪咕", count: (byPlatform.migu ?? []).length },
    { id: "kugou", label: "酷狗", count: (byPlatform.kugou ?? []).length },
    { id: "kuwo", label: "酷我", count: (byPlatform.kuwo ?? []).length },
    { id: "qq", label: "QQ音乐", count: (byPlatform.qq ?? []).length },
    { id: "bilibili", label: "B站音频", count: (byPlatform.bilibili ?? []).length },
    ...(localHits.length > 0 ? [{ id: "local" as const, label: "本地", count: localHits.length }] : []),
  ];

  if (!query.trim()) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-[var(--text-muted)] gap-2">
        <Search className="size-10 opacity-25" />
        <p className="text-sm">在顶部搜索框输入歌名、歌手或专辑</p>
        <p className="text-xs opacity-65">按 Ctrl + K 可随时快速聚焦搜索</p>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col min-h-0 px-5 md:px-6 pt-4 pb-2 gap-3.5">
      <div className="shrink-0 rounded-2xl border border-[var(--border-subtle)] bg-gradient-to-r from-[var(--accent)]/10 via-[var(--bg-surface)] to-[var(--bg-surface)] px-4.5 py-3.5 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="size-9 rounded-xl bg-[var(--accent-soft)] text-[var(--accent)] grid place-items-center shrink-0">
              {loading ? <Loader2 className="size-4 animate-spin" /> : <Search className="size-4" />}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <h1 className="text-lg md:text-xl font-bold tracking-tight truncate">「{query}」</h1>
                <span className="text-[11px] text-[var(--text-muted)] tabular-nums shrink-0">
                  {loading ? "聚合检索中…" : `共 ${allMerged.length} 首结果`}
                </span>
              </div>
              {failed.length > 0 && !loading && (
                <div className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-muted)] mt-0.5">
                  <span>{failed.map((p) => PLATFORMS[p]?.short ?? p).join("、")} 响应超时</span>
                  <button
                    type="button"
                    disabled={retrying}
                    onClick={() => void retryFailed()}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-45 cursor-pointer"
                  >
                    <RotateCw className={`size-3 ${retrying ? "animate-spin" : ""}`} />
                    重试
                  </button>
                </div>
              )}
            </div>
          </div>

          {playableDisplayed.length > 0 && (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => handlePlayAll(false)}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-[var(--accent)] text-[var(--accent-fg)] text-xs font-semibold hover:brightness-105 active:scale-[0.98] cursor-pointer transition-all shadow-sm"
              >
                <Play className="size-3.5 fill-current" />播放全部
              </button>
              <button
                type="button"
                onClick={() => handlePlayAll(true)}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-[var(--bg-elevated)]/85 border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] hover:border-[var(--border-strong)] active:scale-[0.98] cursor-pointer transition-all"
              >
                <Shuffle className="size-3.5" />随机
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`h-7.5 px-3 rounded-lg text-xs font-medium shrink-0 transition-all duration-150 cursor-pointer border ${
                tab === t.id
                  ? "bg-[var(--accent)] text-[var(--accent-fg)] border-transparent shadow-xs"
                  : "bg-[var(--bg-elevated)]/55 border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              }`}
            >
              {t.label}
              {t.count > 0 && <span className={`ml-1 tabular-nums ${tab === t.id ? "opacity-90" : "opacity-60"}`}>{t.count}</span>}
            </button>
          ))}
        </div>
      </div>

      <TrackTable
        songs={displayed}
        showSource
        emptyText={loading ? "正在聚合搜索…" : "未找到匹配歌曲"}
      />

      {canLoadMore && !loading && (
        <div className="shrink-0 flex justify-center py-2">
          <button
            type="button"
            disabled={loadingMore}
            onClick={() => void loadMore()}
            className="inline-flex items-center gap-1.5 h-9 px-6 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] hover:border-[var(--border-strong)] active:scale-[0.98] disabled:opacity-45 cursor-pointer transition-all"
          >
            {loadingMore && <Loader2 className="size-3.5 animate-spin" />}
            {loadingMore ? "加载中…" : "加载更多"}
          </button>
        </div>
      )}
    </div>
  );
}
