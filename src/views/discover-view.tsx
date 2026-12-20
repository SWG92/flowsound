import { useEffect, useState } from "react";
import { Play, Shuffle, RotateCw, WifiOff, Music2 } from "lucide-react";
import { DEFAULT_PLAYLIST_IDS } from "@/lib/constants";
import { fetchPlaylistSongs, getCachedPlaylistSongs } from "@/lib/backend";
import { usePlayerStore } from "@/lib/store";
import { playableSongs } from "@/lib/song-list";
import { shuffle } from "@/lib/roaming";
import { coverImage, fallbackCover } from "@/lib/utils";
import { TrackTable } from "@/components/track-table";
import type { Song } from "@/lib/types";

const CHARTS = [
  { id: "hot", label: "热歌榜", desc: "全网热门单曲实时更新", pid: DEFAULT_PLAYLIST_IDS.hot },
  { id: "rising", label: "飙升榜", desc: "近期热度攀升最快", pid: DEFAULT_PLAYLIST_IDS.rising },
  { id: "new", label: "新歌榜", desc: "近期发行精选新曲", pid: DEFAULT_PLAYLIST_IDS.new },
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
    for (const c of CHARTS) load(c.id);
  }, []);

  const currentMeta = CHARTS.find((c) => c.id === active)!;
  const raw = lists[active];
  const songs = raw ? playableSongs(raw, blacklist) : raw;
  const hero = songs?.[0];

  const handlePlayAll = (doShuffle: boolean) => {
    if (!songs?.length) return;
    const queue = doShuffle ? shuffle(songs) : songs;
    void playSong(queue[0], queue, queue);
  };

  return (
    <div className="h-full flex flex-col min-h-0 px-6 pt-5 pb-2 gap-5">
      {/* 顶部标题 + 极简分段切换 */}
      <div className="flex flex-wrap items-center justify-between gap-3 shrink-0">
        <h1 className="text-2xl font-bold tracking-tight">发现音乐</h1>
        <div className="inline-flex items-center p-1 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
          {CHARTS.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setActive(c.id)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                active === c.id
                  ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] shadow-sm"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>
      </div>

      {/* 克制的专辑式榜单 Hero 行 */}
      <div className="flex items-center gap-5 shrink-0 pb-1">
        <div className="size-20 rounded-xl overflow-hidden bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shrink-0 shadow-md">
          {hero?.album?.picUrl ? (
            <img src={coverImage(hero, 240)} onError={fallbackCover} alt="" className="w-full h-full object-cover" />
          ) : (
            <div className="w-full h-full grid place-items-center text-[var(--text-muted)]">
              <Music2 className="size-7 opacity-40" />
            </div>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2.5">
            <h2 className="text-lg font-bold tracking-tight">{currentMeta.label}</h2>
            <span className="text-xs text-[var(--text-muted)] tabular-nums">
              {songs ? `${songs.length} 首` : raw === undefined ? "加载中…" : "加载失败"}
            </span>
          </div>
          <p className="text-xs text-[var(--text-secondary)] mt-1 truncate">
            {hero ? `榜首：${hero.name} — ${hero.artists.map((a) => a.name).join(" / ")}` : currentMeta.desc}
          </p>
          <div className="flex items-center gap-2 mt-3">
            <button
              type="button"
              disabled={!songs?.length}
              onClick={() => handlePlayAll(false)}
              className="inline-flex items-center gap-1.5 h-8 px-4 rounded-lg bg-[var(--accent)] text-[var(--accent-fg)] text-xs font-semibold hover:opacity-90 disabled:opacity-35 cursor-pointer transition-opacity"
            >
              <Play className="size-3.5 fill-current" />播放全部
            </button>
            <button
              type="button"
              disabled={!songs?.length}
              onClick={() => handlePlayAll(true)}
              className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-35 cursor-pointer transition-colors"
            >
              <Shuffle className="size-3.5" />随机播放
            </button>
          </div>
        </div>
      </div>

      {/* 榜单歌曲列表 */}
      {songs === undefined ? (
        <div className="flex-1 space-y-2 py-2 overflow-hidden">
          {Array.from({ length: 8 }, (_, i) => (
            <div key={i} className="h-12 rounded-lg bg-[var(--bg-surface)] animate-pulse" />
          ))}
        </div>
      ) : songs === null ? (
        <div className="flex-1 flex flex-col items-center justify-center text-[var(--text-muted)] gap-3">
          <WifiOff className="size-8 opacity-50" />
          <p className="text-sm">{currentMeta.label}加载失败</p>
          <button
            type="button"
            onClick={() => load(active, true)}
            className="inline-flex items-center gap-1.5 h-8 px-4 rounded-lg border border-[var(--border-strong)] text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <RotateCw className="size-3.5" />重新加载
          </button>
        </div>
      ) : (
        <TrackTable songs={songs} showSource={false} />
      )}
    </div>
  );
}
