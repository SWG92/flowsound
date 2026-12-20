"use client";

import { useState, useEffect, useMemo } from "react";
import { Clock, Trash2, Flame, History } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LibraryTracks } from "@/components/playlist/library-tracks";
import { MAX_HISTORY } from "@/lib/constants";
import { getPlayCount } from "@/lib/song-list";
import { usePlayerStore } from "@/lib/store";

export default function HistoryPage() {
  const songs = usePlayerStore((s) => s.playHistory);
  const counts = usePlayerStore((s) => s.playCounts);
  const clearHistory = usePlayerStore((s) => s.clearHistory);
  const [mounted, setMounted] = useState(false);
  const [top, setTop] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setMounted(true), 0);
    return () => clearTimeout(t);
  }, []);
  const ranked = useMemo(() => [...songs].sort((a, b) => getPlayCount(counts, b) - getPlayCount(counts, a)), [songs, counts]);

  return (
    <div className="flex flex-col flex-1 min-h-0 gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Clock className="size-6 text-primary" />
          <span className="gradient-text">播放记录</span>
        </h1>
        {mounted && songs.length > 0 && (
          <Button size="sm" variant="ghost" onClick={() => {
            if (window.confirm("清空最近播放记录？已累计的播放次数会保留。")) clearHistory();
          }}>
            <Trash2 className="size-4" />清空记录
          </Button>
        )}
      </div>
      {mounted && (songs.length ? (
        <>
          <div className="flex flex-wrap gap-2 items-center">
            <Button size="sm" aria-pressed={!top} variant={!top ? "secondary" : "ghost"} onClick={() => setTop(false)}>
              <History className="size-4" />最近播放
            </Button>
            <Button size="sm" aria-pressed={top} variant={top ? "secondary" : "ghost"} onClick={() => setTop(true)}>
              <Flame className="size-4" />最常播放
            </Button>
            <span className="text-xs text-muted-foreground">最近 {MAX_HISTORY} 首的累计播放次数</span>
          </div>
          <LibraryTracks key={String(top)} songs={top ? ranked : songs} historyView={top ? "top" : "recent"} />
        </>
      ) : (
        <div className="text-center py-20 text-muted-foreground">
          <Clock className="size-12 mx-auto mb-4 opacity-30" />
          <p className="text-lg mb-2">还没有播放记录</p>
          <p className="text-sm">播放歌曲后会自动记录</p>
        </div>
      ))}
    </div>
  );
}
