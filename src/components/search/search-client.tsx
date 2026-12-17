"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import { Flame, Loader2, Play, RotateCw } from "lucide-react";
import { SearchBar } from "@/components/search/search-bar";
import { SongList } from "@/components/playlist/song-list";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { searchAllPlatforms, searchSongs, getChartSongs } from "@/lib/api";
import { PLATFORMS } from "@/lib/platforms/types";
import { mergeSongs, playableSongs } from "@/lib/song-list";
import { playAll } from "@/lib/play-all";
import { usePlayerStore } from "@/lib/store";
import { useSearchStore } from "@/lib/search-store";
import { cn } from "@/lib/utils";
import type { Song, MusicPlatform } from "@/lib/types";

type Source = "auto" | MusicPlatform;
const sources = ["auto", "netease", "qq", "kugou"] as const;

export function SearchClient({ initialQuery }: { initialQuery: string }) {
  const router = useRouter();
  const query = initialQuery.trim();
  const [platform, setPlatform] = useState<Source>("auto");

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">搜索音乐</h1>
        <div className="sm:w-[64%] max-w-xl">
          <SearchBar key={query} defaultValue={query} onSearch={(q) => router.push(`/search?q=${encodeURIComponent(q)}`)} />
        </div>
      </div>
      {query ? (
        <>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="搜索平台">
            {sources.map((id) => (
              <button
                key={id}
                aria-pressed={platform === id}
                onClick={() => setPlatform(id)}
                className={cn(
                  "px-3 py-2 rounded-full text-xs sm:text-sm transition-colors cursor-pointer",
                  platform === id ? "bg-primary text-primary-foreground" : "bg-foreground/5 text-muted-foreground hover:text-foreground"
                )}
              >
                {id === "auto" ? "全平台" : PLATFORMS[id].name}
              </button>
            ))}
          </div>
          <SearchResults key={`${platform}:${query}`} query={query} platform={platform} />
        </>
      ) : <PopularArtists />}
    </div>
  );
}

function SearchResults({ query, platform }: { query: string; platform: Source }) {
  const [tracks, setSongs] = useState<Song[]>([]);
  const blacklist = usePlayerStore((s) => s.blacklist);
  const songs = playableSongs(tracks, blacklist);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [failed, setFailed] = useState<MusicPlatform[]>([]);
  const [limited, setLimited] = useState(false);
  const endPages = useRef<Partial<Record<MusicPlatform, number>>>({});
  const [hasMore, setHasMore] = useState(false);
  const [page, setPage] = useState(1);
  const active = useRef<AbortController | null>(null);

  // 每个关键词和平台组合对应一个组件实例。快速切换时取消旧请求，滚动事件共用同一把锁。
  const load = useCallback(async (number: number) => {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setLoading(true);
    setError(false);
    try {
      // 先返回的平台先展示，后续只追加新版本，不移动用户正在点击的行。
      const append = (batch: Song[]) => {
        if (!controller.signal.aborted) setSongs((prev) => mergeSongs(prev, batch));
      };
      const result = platform === "auto"
        ? await searchAllPlatforms(query, number, 30, controller.signal, append, endPages.current)
        : await searchSongs(query, number, 30, platform, controller.signal);
      if (controller.signal.aborted) return;
      if (platform !== "auto") append(result.songs);
      if (number === 1) {
        setLimited(!!result.limited);
        endPages.current = {};
      }
      for (const id of result.exhaustedPlatforms ?? []) endPages.current[id] = number;
      setPage(number);
      setHasMore(result.hasMore);
      setFailed(result.failedPlatforms || []);
    } catch {
      if (!controller.signal.aborted) {
        setError(true);
        setPage(number);
      }
    } finally {
      if (active.current === controller) {
        active.current = null;
        setLoading(false);
      }
    }
  }, [platform, query]);

  useEffect(() => {
    const timer = setTimeout(() => void load(1), 0);
    return () => {
      clearTimeout(timer);
      active.current?.abort();
      active.current = null;
    };
  }, [load]);

  const retry = error || failed.length > 0 || (limited && page === 1);
  return (
    <>
      <div className="flex items-center justify-between gap-3 text-sm">
        <p role="status" className="min-w-0 truncate text-muted-foreground">
          {loading && !songs.length ? "正在搜索…" : error && !songs.length ? "搜索中断" :
            <><span className="text-foreground font-medium">「{query}」</span> · 已加载 {songs.length} 首</>}
        </p>
        {songs.length > 0 && <Button className="rounded-full px-4" onClick={() => playAll(songs)}><Play className="fill-current" />播放全部</Button>}
      </div>
      {retry && !loading && (
        <div role="alert" className="flex items-center justify-between gap-2 text-sm px-3 py-2 bg-foreground/5 rounded-xl">
          <span>{error ? (songs.length ? "加载失败，已保留之前的结果" : "搜索失败，请检查网络连接")
            : !failed.length ? "QQ音乐搜索响应异常，暂时只显示联想结果"
            : `${failed.map((id) => PLATFORMS[id].name).join("、")}暂时不可用`}</span>
          <Button size="sm" variant="outline" onClick={() => void load(page)}><RotateCw />重试</Button>
        </div>
      )}
      <div className="flex-1 min-h-0">
        {songs.length ? (
          <SongList songs={songs} virtual fill showPlatform
            onEndReached={hasMore && !loading && !retry ? () => void load(page + 1) : undefined} />
        ) : loading ? (
          <div className="h-full overflow-hidden space-y-3">
            {Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-11 bg-foreground/5" />)}
          </div>
        ) : !error ? (
          <div className="text-center py-10 text-muted-foreground">
            <p className="text-lg mb-2">{hasMore || failed.length || tracks.length ? "本页暂无可播放歌曲" : "未找到相关歌曲"}</p>
            <p className="text-sm">可尝试其他关键词或切换平台</p>
          </div>
        ) : null}
      </div>
      <div className="flex items-center justify-center gap-3 text-xs text-muted-foreground min-h-7">
        {loading && songs.length > 0 ? <Loader2 className="size-4 animate-spin" aria-label="正在加载搜索结果" /> : null}
        {!loading && !error && (
          <>
            <span>已过滤 VIP 和黑名单歌曲</span>
            {hasMore && <Button size="sm" variant="outline" onClick={() => void load(page + 1)}>加载更多</Button>}
          </>
        )}
      </div>
    </>
  );
}

function PopularArtists() {
  const [artists, setArtists] = useState<string[]>([]);
  const router = useRouter();

  useEffect(() => {
    let cancelled = false;
    getChartSongs("hot").then((hot) => {
      const names = hot.map((s) => s.artists?.[0]?.name).filter(Boolean);
      if (!cancelled) setArtists([...new Set(names)].slice(0, 10));
    }).catch(() => {});
    return () => { cancelled = true; };
  }, []);

  return (
    <div className="text-center py-10 text-muted-foreground overflow-y-auto">
      <p className="text-lg mb-2">输入歌名或歌手开始搜索</p>
      <p className="text-sm">网易云音乐 · QQ音乐 · 酷狗音乐</p>
      {artists.length > 0 && (
        <div className="mt-6 max-w-xl mx-auto">
          <p className="text-xs flex items-center justify-center gap-1 mb-3">
            <Flame className="size-3 text-orange-500" />热榜歌手
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            {artists.map((name) => (
              <button key={name} className="px-3 py-2 rounded-full glass text-sm hover:text-primary cursor-pointer"
                onClick={() => {
                  useSearchStore.getState().addToHistory(name);
                  router.push(`/search?q=${encodeURIComponent(name)}`);
                }}>
                {name}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
