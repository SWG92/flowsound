import { useCallback, useEffect, useRef, useState } from "react";
import {
  Flame,
  Headphones,
  LayoutGrid,
  ListOrdered,
  Loader2,
  Music2,
  Play,
  RotateCw,
  Shuffle,
  Sparkles,
  TrendingUp,
  WifiOff,
  Zap,
} from "lucide-react";
import { DEFAULT_PLAYLIST_IDS } from "@/lib/constants";
import {
  fetchCloudPlaylistDetail,
  fetchPlaylistSongs,
  fetchTopPlaylists,
  getCachedPlaylistSongs,
} from "@/lib/backend";
import { usePlayerStore } from "@/lib/store";
import { useToastStore } from "@/lib/toast-store";
import { playableSongs } from "@/lib/song-list";
import { shuffle } from "@/lib/roaming";
import { coverImage, fallbackCover, resizeCoverUrl } from "@/lib/utils";
import { TrackTable } from "@/components/track-table";
import type { CloudPlaylistSummary, Song } from "@/lib/types";

const CHARTS = [
  {
    id: "hot",
    label: "热歌榜",
    sub: "全网热门单曲实时更新",
    pid: DEFAULT_PLAYLIST_IDS.hot,
    icon: Flame,
  },
  {
    id: "rising",
    label: "飙升榜",
    sub: "近期热度攀升最快",
    pid: DEFAULT_PLAYLIST_IDS.rising,
    icon: TrendingUp,
  },
  {
    id: "new",
    label: "新歌榜",
    sub: "近期发行精选新曲",
    pid: DEFAULT_PLAYLIST_IDS.new,
    icon: Sparkles,
  },
  {
    id: "douyin",
    label: "抖音热歌榜",
    sub: "短视频爆款与抖音热歌",
    pid: DEFAULT_PLAYLIST_IDS.douyin,
    icon: Zap,
  },
] as const;

const PLAYLIST_CATS = [
  { label: "推荐", cat: "全部" },
  { label: "网络热歌", cat: "网络歌曲" },
  { label: "华语", cat: "华语" },
  { label: "流行", cat: "流行" },
  { label: "欧美", cat: "欧美" },
  { label: "古风", cat: "古风" },
  { label: "民谣", cat: "民谣" },
  { label: "摇滚", cat: "摇滚" },
  { label: "电子", cat: "电子" },
  { label: "轻音乐", cat: "轻音乐" },
  { label: "ACG", cat: "ACG" },
  { label: "说唱", cat: "说唱" },
  { label: "治愈", cat: "治愈" },
] as const;

type ChartKey = (typeof CHARTS)[number]["id"];
type DiscoverMode = "charts" | "playlists";

function formatPlayCount(count?: number): string {
  if (!count || !Number.isFinite(count) || count <= 0) return "";
  if (count >= 100_000_000) return `${(count / 100_000_000).toFixed(1).replace(/\.0$/, "")}亿`;
  if (count >= 10_000) return `${(count / 10_000).toFixed(1).replace(/\.0$/, "")}万`;
  return String(Math.floor(count));
}

export function DiscoverView() {
  const [mode, setMode] = useState<DiscoverMode>("charts");
  const [active, setActive] = useState<ChartKey>("hot");
  const [lists, setLists] = useState<Partial<Record<ChartKey, Song[] | null>>>(() => {
    const init: Partial<Record<ChartKey, Song[] | null>> = {};
    for (const c of CHARTS) {
      const hit = getCachedPlaylistSongs(c.pid);
      if (hit) init[c.id] = hit;
    }
    return init;
  });

  // 歌单广场状态
  const [cat, setCat] = useState<string>("全部");
  const [plItems, setPlItems] = useState<CloudPlaylistSummary[]>([]);
  const [plPage, setPlPage] = useState(1);
  const [plHasMore, setPlHasMore] = useState(false);
  const [plLoading, setPlLoading] = useState(false);
  const [plLoadingMore, setPlLoadingMore] = useState(false);
  const [plError, setPlError] = useState(false);
  const [playingPlId, setPlayingPlId] = useState<string | null>(null);
  const plGenRef = useRef(0);

  const playSong = usePlayerStore((s) => s.playSong);
  const blacklist = usePlayerStore((s) => s.blacklist);
  const navigate = usePlayerStore((s) => s.navigate);
  const showToast = useToastStore((s) => s.showToast);

  const load = (key: ChartKey, force = false) => {
    const pid = CHARTS.find((c) => c.id === key)!.pid;
    if (force || !getCachedPlaylistSongs(pid)) {
      setLists((prev) => ({ ...prev, [key]: undefined }));
    }
    void fetchPlaylistSongs(pid, force)
      .then((songs) => setLists((prev) => ({ ...prev, [key]: songs })))
      .catch(() => setLists((prev) => ({ ...prev, [key]: null })));
  };

  useEffect(() => {
    for (const c of CHARTS) {
      if (!getCachedPlaylistSongs(c.pid)) {
        load(c.id);
      }
    }
  }, []);

  const loadPlaylists = useCallback((targetCat: string, targetPage: number, append: boolean) => {
    const gen = ++plGenRef.current;
    if (append) {
      setPlLoadingMore(true);
    } else {
      setPlLoading(true);
      setPlError(false);
    }
    void fetchTopPlaylists(targetCat, targetPage, 24)
      .then((res) => {
        if (gen !== plGenRef.current) return;
        const incoming = res.playlists ?? [];
        setPlItems((prev) => {
          if (!append) return incoming;
          const seen = new Set(prev.map((x) => x.id));
          const merged = [...prev];
          for (const item of incoming) {
            if (!seen.has(item.id)) {
              seen.add(item.id);
              merged.push(item);
            }
          }
          return merged;
        });
        setPlPage(targetPage);
        setPlHasMore(!!res.hasMore && incoming.length > 0);
        setPlLoading(false);
        setPlLoadingMore(false);
      })
      .catch(() => {
        if (gen !== plGenRef.current) return;
        if (!append) setPlError(true);
        else showToast("加载更多歌单失败，请稍后重试", "error");
        setPlLoading(false);
        setPlLoadingMore(false);
      });
  }, [showToast]);

  useEffect(() => {
    if (mode !== "playlists") return;
    loadPlaylists(cat, 1, false);
  }, [mode, cat, loadPlaylists]);

  const currentMeta = CHARTS.find((c) => c.id === active)!;
  const currentCatMeta = PLAYLIST_CATS.find((c) => c.cat === cat) ?? PLAYLIST_CATS[0];
  const raw = lists[active];
  const songs = raw ? playableSongs(raw, blacklist) : raw;
  const hero = songs?.[0];
  const heroCoverUrl =
    mode === "charts"
      ? hero?.album?.picUrl
        ? coverImage(hero, 160)
        : ""
      : plItems[0]?.coverUrl
        ? resizeCoverUrl(plItems[0].coverUrl, 160) || "/icon-192.svg"
        : hero?.album?.picUrl
          ? coverImage(hero, 160)
          : "";

  const handlePlayChart = (key: ChartKey, doShuffle: boolean) => {
    const list = lists[key];
    const valid = list ? playableSongs(list, blacklist) : [];
    if (!valid.length) return;
    const queue = doShuffle ? shuffle(valid) : valid;
    void playSong(queue[0], queue, queue);
  };

  const handleQuickPlayPlaylist = async (p: CloudPlaylistSummary, e: React.MouseEvent) => {
    e.stopPropagation();
    if (playingPlId === p.id) return;
    setPlayingPlId(p.id);
    try {
      const detail = await fetchCloudPlaylistDetail(p.id);
      const valid = playableSongs(detail.tracks ?? [], blacklist);
      if (!valid.length) {
        showToast("该歌单暂无可播放曲目", "warning");
        return;
      }
      await playSong(valid[0], valid, valid);
    } catch {
      showToast("获取歌单曲目失败，请稍后重试", "error");
    } finally {
      setPlayingPlId((cur) => (cur === p.id ? null : cur));
    }
  };

  return (
    <div className="relative h-full flex flex-col min-h-0 px-4 sm:px-6 pt-4 sm:pt-5 pb-2 gap-4 overflow-hidden">
      {/* 柔和封面顶部氛围光晕（遮罩渐隐，彻底消除浅色主题黑框） */}
      {heroCoverUrl && (
        <div className="pointer-events-none absolute inset-x-0 top-0 h-56 overflow-hidden fs-hero-glow opacity-[0.13] dark:opacity-[0.22]">
          <img
            src={heroCoverUrl}
            onError={fallbackCover}
            alt=""
            aria-hidden="true"
            decoding="async"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover blur-[80px] scale-125 saturate-150 brightness-115 dark:brightness-95"
          />
        </div>
      )}

      {/* 顶部沉浸式 Hero 横幅卡片 */}
      <div className="relative z-10 flex flex-wrap items-center justify-between gap-3.5 shrink-0 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/85 backdrop-blur-xl px-4.5 py-3.5 shadow-xs">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="relative size-13 rounded-xl overflow-hidden bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shrink-0 shadow-sm">
            {mode === "charts" && hero?.album?.picUrl ? (
              <img
                src={coverImage(hero, 160)}
                onError={fallbackCover}
                alt=""
                decoding="async"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            ) : mode === "playlists" && plItems[0]?.coverUrl ? (
              <img
                src={resizeCoverUrl(plItems[0].coverUrl, 160) || "/icon-192.svg"}
                onError={fallbackCover}
                alt=""
                decoding="async"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full grid place-items-center text-[var(--accent)] bg-[var(--accent-soft)]">
                <Music2 className="size-5" />
              </div>
            )}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-xl font-bold tracking-tight">发现音乐</h1>
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] font-semibold">
                {mode === "charts" ? currentMeta.label : `歌单 · ${currentCatMeta.label}`}
              </span>
            </div>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5 truncate">
              {mode === "charts"
                ? `${
                    hero
                      ? `榜首热播：${hero.name} · ${hero.artists.map((a) => a.name).join(" / ")}`
                      : "全平台实时热榜与精选可播好歌"
                  }${songs && songs.length > 0 ? ` · 共 ${songs.length} 首` : ""}`
                : `探索精选主题与流派歌单${plItems.length > 0 ? ` · 已呈现 ${plItems.length} 张` : ""}`}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* 分段切换胶囊：排行榜 | 歌单广场 */}
          <div className="inline-flex items-center h-9 p-1 gap-0.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
            <button
              type="button"
              aria-pressed={mode === "charts"}
              onClick={() => setMode("charts")}
              className={`inline-flex items-center gap-1.5 h-7 px-3 rounded-lg text-xs font-medium cursor-pointer transition-colors duration-100 ${
                mode === "charts"
                  ? "bg-[var(--accent)] text-[var(--accent-fg)] shadow-xs"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              }`}
            >
              <ListOrdered className="size-3.5" />
              排行榜
            </button>
            <button
              type="button"
              aria-pressed={mode === "playlists"}
              onClick={() => setMode("playlists")}
              className={`inline-flex items-center gap-1.5 h-7 px-3 rounded-lg text-xs font-medium cursor-pointer transition-colors duration-100 ${
                mode === "playlists"
                  ? "bg-[var(--accent)] text-[var(--accent-fg)] shadow-xs"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              }`}
            >
              <LayoutGrid className="size-3.5" />
              歌单广场
            </button>
          </div>

          {mode === "charts" ? (
            <>
              <button
                type="button"
                title={`刷新${currentMeta.label}`}
                aria-label={`刷新${currentMeta.label}`}
                onClick={() => load(active, true)}
                className="size-9 rounded-xl grid place-items-center bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] hover:border-[var(--border-strong)] cursor-pointer transition-all"
              >
                <RotateCw className={`size-4 ${songs === undefined ? "animate-spin" : ""}`} />
              </button>
              <button
                type="button"
                disabled={!songs?.length}
                onClick={() => handlePlayChart(active, false)}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-[var(--accent)] text-[var(--accent-fg)] text-xs font-semibold hover:brightness-105 active:scale-[0.98] disabled:opacity-35 cursor-pointer transition-all shadow-sm"
              >
                <Play className="size-3.5 fill-current" />播放全部
              </button>
              <button
                type="button"
                disabled={!songs?.length}
                onClick={() => handlePlayChart(active, true)}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] hover:border-[var(--border-strong)] active:scale-[0.98] disabled:opacity-35 cursor-pointer transition-all"
              >
                <Shuffle className="size-3.5" />随机播放
              </button>
            </>
          ) : (
            <button
              type="button"
              title="刷新歌单广场"
              aria-label="刷新歌单广场"
              onClick={() => loadPlaylists(cat, 1, false)}
              className="size-9 rounded-xl grid place-items-center bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] hover:border-[var(--border-strong)] cursor-pointer transition-all"
            >
              <RotateCw className={`size-4 ${plLoading ? "animate-spin" : ""}`} />
            </button>
          )}
        </div>
      </div>

      {mode === "charts" ? (
        <>
          {/* 四张专辑质感视觉榜单卡片 */}
          <div
            role="tablist"
            aria-label="发现音乐榜单"
            className="relative z-10 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 shrink-0"
          >
            {CHARTS.map((c) => {
              const chartRaw = lists[c.id];
              const chartSongs = chartRaw ? playableSongs(chartRaw, blacklist) : [];
              const top = chartSongs[0];
              const selected = active === c.id;
              const Icon = c.icon;

              return (
                <div
                  key={c.id}
                  role="tab"
                  tabIndex={0}
                  aria-selected={selected}
                  data-chart={c.id}
                  data-active={selected ? "true" : "false"}
                  onClick={() => setActive(c.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setActive(c.id);
                    }
                  }}
                  className={`group relative rounded-2xl p-3 flex items-center gap-2.5 backdrop-blur-md transition-all duration-200 cursor-pointer overflow-hidden ${
                    selected
                      ? "border border-[var(--accent)]/75 ring-1 ring-inset ring-[var(--accent)]/35 bg-[var(--accent-soft)] shadow-[0_12px_28px_-14px_var(--accent)]"
                      : "border border-[var(--border-subtle)] bg-[var(--bg-surface)]/90 hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:shadow-md"
                  }`}
                >
                  {selected && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-4 bottom-0 h-[3px] rounded-t-full bg-[var(--accent)]"
                    />
                  )}

                  <div
                    className={`relative size-12 rounded-xl overflow-hidden bg-[var(--bg-elevated)] shrink-0 shadow-sm transition-all ${
                      selected ? "ring-2 ring-[var(--accent)]/45" : "border border-[var(--border-subtle)]"
                    }`}
                  >
                    {top?.album?.picUrl ? (
                      <img
                        src={coverImage(top, 160)}
                        onError={fallbackCover}
                        alt=""
                        decoding="async"
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300 ease-out"
                      />
                    ) : (
                      <div className="w-full h-full grid place-items-center text-[var(--text-muted)]">
                        <Music2 className="size-5 opacity-40" />
                      </div>
                    )}
                    <button
                      type="button"
                      title={`播放${c.label}`}
                      aria-label={`播放${c.label}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setActive(c.id);
                        handlePlayChart(c.id, false);
                      }}
                      className="absolute inset-0 bg-black/45 backdrop-blur-[1px] opacity-0 group-hover:opacity-100 grid place-items-center transition-opacity duration-200 cursor-pointer"
                    >
                      <span className="size-7 rounded-full bg-white text-[#121218] grid place-items-center shadow-md scale-90 group-hover:scale-100 transition-transform duration-200">
                        <Play className="size-3.5 fill-current ml-0.5" />
                      </span>
                    </button>
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1.5 min-w-0">
                      <span
                        className={`inline-flex items-center gap-1 min-w-0 text-[13.5px] font-bold tracking-tight ${
                          selected ? "text-[var(--accent)]" : "text-[var(--text-primary)]"
                        }`}
                      >
                        <Icon className={`size-3.5 shrink-0 ${selected ? "text-[var(--accent)]" : "text-[var(--text-muted)]"}`} />
                        <span className="truncate">{c.label}</span>
                      </span>
                      {selected ? (
                        <span className="text-[10px] leading-none px-1.5 py-0.5 rounded-full bg-[var(--accent)] text-[var(--accent-fg)] font-semibold whitespace-nowrap shrink-0">
                          当前
                        </span>
                      ) : (
                        <span className="text-[11px] tabular-nums text-[var(--text-muted)] whitespace-nowrap shrink-0">
                          {chartSongs.length > 0 ? `${chartSongs.length} 首` : chartRaw === undefined ? "…" : "0"}
                        </span>
                      )}
                    </div>
                    <p
                      className={`text-[11.5px] truncate mt-1 ${
                        selected ? "text-[var(--text-primary)]/85" : "text-[var(--text-secondary)]"
                      }`}
                    >
                      {selected && chartSongs.length > 0 ? `${chartSongs.length} 首 · ` : ""}
                      {top ? `${top.name} · ${top.artists.map((a) => a.name).join("/")}` : c.sub}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>

          {/* 榜单歌曲列表 */}
          <div className="relative z-10 flex-1 min-h-0 flex flex-col">
            {songs === undefined ? (
              <div className="flex-1 space-y-2 py-2 overflow-hidden">
                {Array.from({ length: 8 }, (_, i) => (
                  <div key={i} className="h-13 rounded-xl bg-[var(--bg-surface)] animate-pulse" />
                ))}
              </div>
            ) : songs === null ? (
              <div className="flex-1 flex flex-col items-center justify-center text-[var(--text-muted)] gap-3">
                <WifiOff className="size-8 opacity-50" />
                <p className="text-sm">{currentMeta.label}加载失败</p>
                <button
                  type="button"
                  onClick={() => load(active, true)}
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
                >
                  <RotateCw className="size-3.5" />重新加载
                </button>
              </div>
            ) : (
              <TrackTable songs={songs} showSource={false} />
            )}
          </div>
        </>
      ) : (
        <>
          {/* 歌单广场顶部分类标签栏 */}
          <div
            aria-label="歌单分类"
            className="relative z-10 flex items-center gap-2 overflow-x-auto no-scrollbar shrink-0 pb-0.5"
          >
            {PLAYLIST_CATS.map((item) => {
              const selected = cat === item.cat;
              return (
                <button
                  key={item.cat}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => {
                    if (cat !== item.cat) {
                      setPlItems([]);
                      setCat(item.cat);
                    }
                  }}
                  className={`shrink-0 h-8 px-3.5 rounded-xl text-xs font-medium border cursor-pointer transition-all ${
                    selected
                      ? "bg-[var(--accent)] border-[var(--accent)] text-[var(--accent-fg)] font-semibold shadow-xs"
                      : "bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] hover:border-[var(--border-strong)]"
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          {/* 歌单广场响应式网格 */}
          <div className="relative z-10 flex-1 min-h-0 overflow-y-auto pr-1 pb-4">
            {plLoading && plItems.length === 0 ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
                {Array.from({ length: 10 }, (_, i) => (
                  <div key={i} className="space-y-2.5 p-2.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/50">
                    <div className="aspect-square rounded-xl bg-[var(--bg-hover)] animate-pulse" />
                    <div className="h-3.5 w-4/5 rounded bg-[var(--bg-hover)] animate-pulse" />
                    <div className="h-3 w-1/2 rounded bg-[var(--bg-hover)] animate-pulse" />
                  </div>
                ))}
              </div>
            ) : plError && plItems.length === 0 ? (
              <div className="h-full min-h-[240px] flex flex-col items-center justify-center text-[var(--text-muted)] gap-3">
                <WifiOff className="size-8 opacity-50" />
                <p className="text-sm">歌单广场加载失败</p>
                <button
                  type="button"
                  onClick={() => loadPlaylists(cat, 1, false)}
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
                >
                  <RotateCw className="size-3.5" />重新加载
                </button>
              </div>
            ) : plItems.length === 0 ? (
              <div className="h-full min-h-[240px] flex flex-col items-center justify-center text-[var(--text-muted)] gap-2">
                <Music2 className="size-10 opacity-30" />
                <p className="text-sm">该分类下暂无精选歌单</p>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
                  {plItems.map((p) => {
                    const countLabel = formatPlayCount(p.playCount);
                    const isStarting = playingPlId === p.id;
                    return (
                      <div
                        key={p.id}
                        role="link"
                        tabIndex={0}
                        onClick={() => navigate("cloud-playlist", { cloudPlaylist: p })}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            navigate("cloud-playlist", { cloudPlaylist: p });
                          }
                        }}
                        className="group rounded-2xl p-2.5 border border-[var(--border-subtle)] bg-[var(--bg-surface)]/85 hover:bg-[var(--bg-hover)] hover:border-[var(--border-strong)] transition-all duration-200 cursor-pointer flex flex-col"
                      >
                        <div className="relative aspect-square rounded-xl overflow-hidden bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shadow-xs">
                          <img
                            src={resizeCoverUrl(p.coverUrl, 320) || "/icon-192.svg"}
                            onError={fallbackCover}
                            alt={p.name}
                            loading="lazy"
                            decoding="async"
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300 ease-out"
                          />
                          {countLabel && (
                            <span className="pointer-events-none absolute top-2 right-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/52 backdrop-blur-md text-white text-[10.5px] font-medium tabular-nums ring-1 ring-white/15">
                              <Headphones className="size-2.5 opacity-90" />
                              {countLabel}
                            </span>
                          )}
                          <button
                            type="button"
                            title={`即刻播放「${p.name}」`}
                            aria-label={`播放歌单 ${p.name}`}
                            onClick={(e) => void handleQuickPlayPlaylist(p, e)}
                            className={`absolute right-2.5 bottom-2.5 size-9.5 rounded-full bg-[var(--accent)] text-[var(--accent-fg)] grid place-items-center shadow-lg transition-all duration-200 cursor-pointer hover:scale-105 active:scale-95 ${
                              isStarting
                                ? "opacity-100 translate-y-0"
                                : "opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 focus-visible:opacity-100 focus-visible:translate-y-0"
                            }`}
                          >
                            {isStarting ? (
                              <Loader2 className="size-4 animate-spin" />
                            ) : (
                              <Play className="size-4 fill-current ml-0.5" />
                            )}
                          </button>
                        </div>

                        <h3
                          title={p.name}
                          className="mt-2.5 text-[13px] font-semibold leading-snug text-[var(--text-primary)] group-hover:text-[var(--accent)] line-clamp-2 transition-colors min-h-[2.25rem]"
                        >
                          {p.name}
                        </h3>
                        <p className="mt-1 text-[11.5px] text-[var(--text-muted)] truncate">
                          {p.creator ? `by ${p.creator}` : p.trackCount ? `${p.trackCount} 首` : "云端精选"}
                        </p>
                      </div>
                    );
                  })}
                </div>

                {plHasMore && (
                  <div className="mt-5 flex justify-center">
                    <button
                      type="button"
                      disabled={plLoadingMore}
                      onClick={() => loadPlaylists(cat, plPage + 1, true)}
                      className="inline-flex items-center gap-1.5 h-9 px-5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] text-xs font-medium text-[var(--text-primary)] disabled:opacity-50 cursor-pointer transition-all"
                    >
                      {plLoadingMore && <Loader2 className="size-3.5 animate-spin text-[var(--accent)]" />}
                      {plLoadingMore ? "加载中…" : "加载更多"}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
