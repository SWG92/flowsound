import { useEffect, useState } from "react";
import { Play, Shuffle, RotateCw, WifiOff, Music2, Flame, TrendingUp, Sparkles } from "lucide-react";
import { DEFAULT_PLAYLIST_IDS } from "@/lib/constants";
import { fetchPlaylistSongs, getCachedPlaylistSongs } from "@/lib/backend";
import { usePlayerStore } from "@/lib/store";
import { playableSongs } from "@/lib/song-list";
import { shuffle } from "@/lib/roaming";
import { coverImage, fallbackCover } from "@/lib/utils";
import { TrackTable } from "@/components/track-table";
import type { Song } from "@/lib/types";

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
] as const;

type ChartKey = (typeof CHARTS)[number]["id"];

export function DiscoverView() {
  const [active, setActive] = useState<ChartKey>("hot");
  const [lists, setLists] = useState<Partial<Record<ChartKey, Song[] | null>>>(() => {
    const init: Partial<Record<ChartKey, Song[] | null>> = {};
    for (const c of CHARTS) {
      const hit = getCachedPlaylistSongs(c.pid);
      if (hit) init[c.id] = hit;
    }
    return init;
  });
  const playSong = usePlayerStore((s) => s.playSong);
  const blacklist = usePlayerStore((s) => s.blacklist);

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

  const currentMeta = CHARTS.find((c) => c.id === active)!;
  const raw = lists[active];
  const songs = raw ? playableSongs(raw, blacklist) : raw;
  const hero = songs?.[0];

  const handlePlayChart = (key: ChartKey, doShuffle: boolean) => {
    const list = lists[key];
    const valid = list ? playableSongs(list, blacklist) : [];
    if (!valid.length) return;
    const queue = doShuffle ? shuffle(valid) : valid;
    void playSong(queue[0], queue, queue);
  };

  return (
    <div className="relative h-full flex flex-col min-h-0 px-6 pt-5 pb-2 gap-4 overflow-hidden">
      {/* 柔和封面顶部氛围光晕 */}
      {hero?.album?.picUrl && (
        <div className="pointer-events-none absolute inset-x-0 top-0 h-64 overflow-hidden opacity-28 dark:opacity-22">
          <img
            src={coverImage(hero, 240)}
            alt=""
            aria-hidden="true"
            className="w-full h-full object-cover blur-[86px] scale-125 saturate-150"
          />
          <div className="absolute inset-0 bg-gradient-to-b from-transparent via-[var(--stage-bg)]/65 to-transparent" />
        </div>
      )}

      {/* 顶部沉浸式 Hero 横幅卡片 */}
      <div className="relative z-10 flex flex-wrap items-center justify-between gap-4 shrink-0 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/85 backdrop-blur-xl px-4.5 py-3.5 shadow-xs">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="relative size-13 rounded-xl overflow-hidden bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shrink-0 shadow-sm">
            {hero?.album?.picUrl ? (
              <img
                src={coverImage(hero, 160)}
                onError={fallbackCover}
                alt=""
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full grid place-items-center text-[var(--accent)] bg-[var(--accent-soft)]">
                <Music2 className="size-5" />
              </div>
            )}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold tracking-tight">发现音乐</h1>
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] font-semibold">
                {currentMeta.label}
              </span>
            </div>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5 truncate">
              {hero
                ? `榜首热播：${hero.name} · ${hero.artists.map((a) => a.name).join(" / ")}`
                : "全平台实时热榜与精选可播好歌"}
              {songs && songs.length > 0 ? ` · 共 ${songs.length} 首` : ""}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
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
        </div>
      </div>

      {/* 三张专辑质感视觉榜单卡片：未选中保持纯净中性玻璃面，选中态提供明确强调色边框、柔光底与底部指示条 */}
      <div
        role="tablist"
        aria-label="发现音乐榜单"
        className="relative z-10 grid grid-cols-1 sm:grid-cols-3 gap-3.5 shrink-0"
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
              className={`group relative rounded-2xl p-3.5 flex items-center gap-3.5 backdrop-blur-md transition-all duration-200 cursor-pointer overflow-hidden ${
                selected
                  ? "border border-[var(--accent)]/75 ring-1 ring-inset ring-[var(--accent)]/35 bg-[var(--accent-soft)] shadow-[0_12px_28px_-14px_var(--accent)]"
                  : "border border-[var(--border-subtle)] bg-[var(--bg-surface)]/90 hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:shadow-md"
              }`}
            >
              {/* 选中底部高辨识度指示条 */}
              {selected && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-4 bottom-0 h-[3px] rounded-t-full bg-[var(--accent)]"
                />
              )}

              <div
                className={`relative size-15 rounded-xl overflow-hidden bg-[var(--bg-elevated)] shrink-0 shadow-sm transition-all ${
                  selected ? "ring-2 ring-[var(--accent)]/45" : "border border-[var(--border-subtle)]"
                }`}
              >
                {top?.album?.picUrl ? (
                  <img
                    src={coverImage(top, 160)}
                    onError={fallbackCover}
                    alt=""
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
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 text-sm font-bold tracking-tight ${
                      selected ? "text-[var(--accent)]" : "text-[var(--text-primary)]"
                    }`}
                  >
                    <Icon className={`size-3.5 shrink-0 ${selected ? "text-[var(--accent)]" : "text-[var(--text-muted)]"}`} />
                    {c.label}
                    {selected && (
                      <span className="text-[10px] leading-none px-1.5 py-0.5 rounded-full bg-[var(--accent)] text-[var(--accent-fg)] font-semibold">
                        当前
                      </span>
                    )}
                  </span>
                  <span
                    className={`text-[11px] tabular-nums shrink-0 ${
                      selected ? "text-[var(--accent)] font-semibold" : "text-[var(--text-muted)]"
                    }`}
                  >
                    {chartSongs.length > 0 ? `${chartSongs.length} 首` : chartRaw === undefined ? "…" : "0"}
                  </span>
                </div>
                <p
                  className={`text-xs truncate mt-1.5 ${
                    selected ? "text-[var(--text-primary)]/85" : "text-[var(--text-secondary)]"
                  }`}
                >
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
    </div>
  );
}
