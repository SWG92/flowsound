"use client";

import { useEffect, useMemo, useState } from "react";
import { Flame, TrendingUp, Sparkles, Play, WifiOff, RotateCw, Shuffle } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { SongList } from "@/components/playlist/song-list";
import { SearchBar } from "@/components/search/search-bar";
import { getChartSongs } from "@/lib/api";
import { usePlayerStore } from "@/lib/store";
import { playAll } from "@/lib/play-all";
import { playableSongs } from "@/lib/song-list";
import { shuffle } from "@/lib/roaming";
import { coverImage, fallbackCover } from "@/lib/utils";
import type { Song } from "@/lib/types";

const charts = [
  { id: "hot", name: "热歌榜", icon: Flame },
  { id: "rising", name: "飙升榜", icon: TrendingUp },
  { id: "new", name: "新歌榜", icon: Sparkles },
] as const;
type Chart = typeof charts[number]["id"];
// undefined 加载中，null 请求失败。每张榜单分别展示结果、重试。
type ChartState = Partial<Record<Chart, Song[] | null>>;

export default function Home() {
  const [raw, setLists] = useState<ChartState>({});
  const [activeTab, setActiveTab] = useState<Chart>("hot");

  const blacklist = usePlayerStore((s) => s.blacklist);
  const lists = useMemo(() => {
    const result: ChartState = {};
    for (const { id } of charts) {
      const tracks = raw[id];
      result[id] = tracks ? playableSongs(tracks, blacklist) : tracks;
    }
    return result;
  }, [raw, blacklist]);

  function load(id: Chart) {
    return getChartSongs(id)
      .then((songs) => setLists((prev) => ({ ...prev, [id]: songs })))
      .catch(() => setLists((prev) => ({ ...prev, [id]: null })));
  }

  useEffect(() => {
    for (const { id } of charts) void load(id);
  }, []);

  return (
    <div className="discovery flex-1 min-h-0 flex flex-col gap-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <h1 className="text-2xl md:text-[26px] font-bold tracking-tight">发现音乐</h1>
        <div className="sm:w-[56%] max-w-lg"><SearchBar /></div>
      </div>
      <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as Chart)} className="gap-4 flex-1 min-h-0 flex flex-col">
        <TabsList aria-label="选择榜单" className="grid grid-cols-3 w-full h-auto! p-0 gap-2 md:gap-4 bg-transparent">
          {charts.map(({ id, name, icon: Icon }) => {
            const first = lists[id]?.[0];
            return (
              <TabsTrigger key={id} value={id} aria-label={name} className="chart-tab" data-chart={id}>
                <span className="min-w-0 text-left relative z-10">
                  <span className="flex items-center gap-1.5 sm:gap-2 text-sm sm:text-lg xl:text-xl font-bold">
                    <Icon />{name}
                  </span>
                  <span className="hidden lg:block truncate text-xs mt-1.5 opacity-90">
                    {first ? `${first.name} · ${first.artists.map((a) => a.name).join(" / ")}` :
                      lists[id] === undefined ? "正在加载…" : lists[id] === null ? "加载失败" : "暂无可播放歌曲"}
                  </span>
                </span>
                {first && (
                  <span className="chart-sleeve" aria-hidden="true">
                    <img src={coverImage(first, 180)} onError={fallbackCover} decoding="async" alt="" />
                  </span>
                )}
              </TabsTrigger>
            );
          })}
        </TabsList>
        {charts.map(({ id, name }) => {
          const songs = lists[id];
          return (
            <TabsContent key={id} value={id} className="flex-1 min-h-0 flex flex-col gap-3">
              {songs === undefined ? (
                <div className="space-y-3 overflow-hidden" role="status" aria-label="加载榜单">
                  {Array.from({ length: 10 }, (_, i) => <Skeleton key={i} className="h-11 bg-foreground/5" />)}
                </div>
              ) : songs === null ? (
                <div role="status" className="flex flex-col items-center my-auto text-muted-foreground">
                  <WifiOff className="size-9 mb-3 opacity-60" />
                  <p className="mb-4">{name}加载失败，请检查网络后重试</p>
                  <Button variant="outline" onClick={() => {
                    setLists((prev) => ({ ...prev, [id]: undefined }));
                    void load(id);
                  }}>
                    <RotateCw />重新加载
                  </Button>
                </div>
              ) : (
                <>
                  <div className="flex items-center gap-2">
                    <h2 className="font-bold text-lg">{name}</h2>
                    <span className="text-muted-foreground text-xs mr-auto">
                      <span className="hidden sm:inline">网易云音乐 · </span>{songs.length} 首
                    </span>
                    <Button variant="outline" size="icon" className="size-8 rounded-full" title="打乱顺序播放" disabled={!songs.length}
                      onClick={() => playAll(shuffle(songs))}><Shuffle /></Button>
                    <Button className="rounded-full px-4 h-8" disabled={!songs.length} onClick={() => playAll(songs)}>
                      <Play className="fill-current" />播放全部
                    </Button>
                  </div>
                  <div className="flex-1 min-h-0"><SongList songs={songs} virtual fill /></div>
                </>
              )}
            </TabsContent>
          );
        })}
      </Tabs>
    </div>
  );
}
