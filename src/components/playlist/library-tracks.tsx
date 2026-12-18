"use client";

import { useMemo, useState } from "react";
import { CheckSquare, Play, Shuffle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { durationLabel, libraryView, type Order } from "@/lib/library-tracks";
import { PLATFORMS } from "@/lib/platforms/types";
import { playAll } from "@/lib/play-all";
import { shuffle } from "@/lib/roaming";
import { songKey } from "@/lib/song-list";
import { usePlayerStore } from "@/lib/store";
import type { MusicPlatform, Song } from "@/lib/types";
import { AddToPlaylist } from "./add-to-playlist";
import { SongList } from "./song-list";
import { SongSearchInput } from "./song-search";

interface LibraryProps {
  songs: Song[];
  playlistId?: string;
  onRemoveFromPlaylist?: (song: Song) => void;
  onReorder?: (from: number, to: number) => void;
  historyView?: "recent" | "top";
}

const selectClass = "h-9 min-w-0 rounded-lg border border-input bg-background/60 px-2 text-sm cursor-pointer focus-visible:outline-primary";

export function LibraryTracks({ songs, playlistId, onRemoveFromPlaylist, onReorder,
  historyView }: LibraryProps) {
  const originalLabel = historyView === "top" ? "按播放次数" : historyView === "recent" ? "最近播放优先" : "默认顺序";
  const blacklist = usePlayerStore((s) => s.blacklist);
  const counts = usePlayerStore((s) => s.playCounts);
  const hasQueue = usePlayerStore((s) => !!s.currentSong);
  const { showToast } = useToast();
  const [query, setQuery] = useState("");
  const [platform, setPlatform] = useState<MusicPlatform | "all">("all");
  const [order, setOrder] = useState<Order>("original");
  const [keys, setKeys] = useState<Set<string> | null>(null);
  const [adding, setAdding] = useState(false);
  const { tracks, total } = useMemo(() => libraryView(songs, blacklist, query, platform, order, counts),
    [songs, blacklist, query, platform, order, counts]);
  const selected = keys ? tracks.filter((s) => keys.has(songKey(s))) : [];
  const filtered = !!query.trim() || platform !== "all";
  const duration = durationLabel(tracks);

  function toggle(song: Song) {
    const next = new Set(keys);
    const key = songKey(song);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setKeys(next);
  }

  function append() {
    const n = usePlayerStore.getState().appendQueue(selected);
    showToast(n ? `已将 ${n} 首加入队列` : "所选歌曲已在队列中", n ? "success" : "info");
    setKeys(null);
  }

  // 未筛选时传入完整歌单，由 SongList 把可见行映射回原始下标。
  const reorder = !filtered && !keys && order === "original" ? onReorder : undefined;

  return (
    <div className={playlistId ? "space-y-3" : "flex flex-col flex-1 min-h-0 gap-3"}>
      <div className="grid grid-cols-2 sm:grid-cols-[minmax(0,1fr)_auto_auto] gap-2">
        <div className="col-span-2 sm:col-span-1">
          <SongSearchInput value={query} onChange={(v) => { setQuery(v); if (keys) setKeys(new Set()); }} />
        </div>
        <select aria-label="筛选平台" className={selectClass} value={platform}
          onChange={(e) => { setPlatform(e.target.value as typeof platform); if (keys) setKeys(new Set()); }}>
          <option value="all">全部平台</option>
          {Object.values(PLATFORMS).map((p) => <option value={p.id} key={p.id}>{p.name}</option>)}
        </select>
        <select aria-label="排序方式" className={selectClass} value={order}
          onChange={(e) => setOrder(e.target.value as Order)}>
          <option value="original">{originalLabel}</option>
          <option value="reverse">反向排列</option>
          <option value="title">按歌名</option>
          <option value="artist">按歌手</option>
          <option value="duration">时长优先</option>
          {historyView !== "top" && <option value="count">播放次数优先</option>}
        </select>
      </div>
      <div className="flex flex-wrap gap-2 items-center shrink-0">
        {keys ? (
          <>
            <span className="text-sm font-medium text-primary" role="status">已选 {selected.length} 首</span>
            <Button size="sm" variant="ghost" disabled={!tracks.length}
              onClick={() => setKeys(selected.length === tracks.length ? new Set() : new Set(tracks.map(songKey)))}>
              {tracks.length && selected.length === tracks.length ? "取消全选" : "全选"}
            </Button>
            <Button size="sm" disabled={!selected.length} onClick={() => setAdding(true)}>添加到歌单</Button>
            {hasQueue && <Button size="sm" variant="outline" disabled={!selected.length} onClick={append}>加入队列</Button>}
            <Button size="sm" variant="outline" disabled={!selected.length}
              onClick={() => { playAll(selected); setKeys(null); }}>播放所选</Button>
            <Button size="sm" variant="ghost" onClick={() => setKeys(null)}>完成</Button>
          </>
        ) : (
          <>
            <p role="status" className="mr-auto text-xs text-muted-foreground tabular-nums">
              {filtered ? `${tracks.length} / ${total}` : total} 首{duration && " · " + duration}
            </p>
            <Button size="sm" variant="outline" disabled={!tracks.length} onClick={() => setKeys(new Set())}>
              <CheckSquare className="size-4" />批量选择
            </Button>
            <Button className="size-8" size="icon" variant="outline" disabled={tracks.length < 2}
              title="打乱后播放" aria-label="打乱后播放" onClick={() => playAll(shuffle(tracks))}>
              <Shuffle className="size-4" />
            </Button>
            <Button size="sm" disabled={!tracks.length} onClick={() => playAll(tracks)}>
              <Play className="size-4" />{filtered ? "播放结果" : "播放全部"}
            </Button>
          </>
        )}
      </div>
      {tracks.length ? (
        <div className={playlistId ? undefined : "flex-1 min-h-0"}>
          <SongList key={JSON.stringify([query, platform, order])} songs={reorder ? songs : tracks} virtual fill={!playlistId} showPlatform
            counts={historyView || order === "count" ? counts : undefined}
            playlistId={playlistId} onRemoveFromPlaylist={onRemoveFromPlaylist} onReorder={reorder}
            selection={keys ? { keys, toggle } : undefined} />
        </div>
      ) : (
        <div className="text-center py-8 text-sm text-muted-foreground">
          {total ? (
            <>
              <p>没有匹配的歌曲</p>
              <Button className="mt-3" variant="outline" size="sm"
                onClick={() => { setQuery(""); setPlatform("all"); setKeys(null); }}>清除筛选</Button>
            </>
          ) : "暂无可播放歌曲，已隐藏黑名单和 VIP 歌曲"}
        </div>
      )}
      {adding && <AddToPlaylist songs={selected} onClose={() => setAdding(false)} />}
    </div>
  );
}
