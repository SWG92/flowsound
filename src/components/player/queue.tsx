"use client";

import { useState, useMemo, useCallback, useEffect, useRef } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { X, Lock, GripVertical, Trash2, Save, LocateFixed, Search, ListPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { usePlayerStore } from "@/lib/store";
import { useToast } from "@/components/ui/toast";
import { cn, getCoverUrl, coverImage, fallbackCover } from "@/lib/utils";
import { STORAGE_KEYS } from "@/lib/constants";
import { useDominantColor } from "@/hooks/use-dominant-color";

/** hex → rgba（带透明度） */
function hexA(hex: string, alpha: number): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

export function PlayQueue() {
  const open = usePlayerStore((s) => s.showQueue);
  return open ? <QueuePanel /> : null;
}

function QueuePanel() {
  "use no memo"; // TanStack Virtual 依赖可变实例，滚动时必须重新计算可见行。
  // 字段级订阅：currentTime 等高频切片变化不再引发整个队列列表重渲染
  const queue = usePlayerStore((s) => s.queue);
  const currentSong = usePlayerStore((s) => s.currentSong);
  const playSong = usePlayerStore((s) => s.playSong);
  const showQueue = usePlayerStore((s) => s.showQueue);
  const setShowQueue = usePlayerStore((s) => s.setShowQueue);
  const reorderQueue = usePlayerStore((s) => s.reorderQueue);
  const removeFromQueue = usePlayerStore((s) => s.removeFromQueue);
  const currentIndex = usePlayerStore((s) => s.queueIndex);
  const playNext = usePlayerStore((s) => s.playNext);
  const [query, setQuery] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);
  const normalize = (s: string) => s.normalize("NFKC").toLowerCase().trim();
  const term = normalize(query);
  const rows = useMemo(() => queue.flatMap((song, index) => {
    const label = [song.name, ...song.artists.map((a) => a.name), song.album?.name].join(" ");
    return !term || normalize(label).includes(term) ? [index] : [];
  }), [queue, term]);
  const clearQueue = usePlayerStore((s) => s.clearQueue);
  const { showToast } = useToast();
  // 浮在全屏播放页上层时：切换为深色玻璃（.dark 作用域下 glass 用深色变量，
  // 融入全屏页深色背景而非浅色主题的白玻璃），并下移避开全屏页顶部按钮栏
  const fullPlayerOpen = usePlayerStore((s) => s.showFullPlayer);
  // 专辑主色（与全屏页共用取色缓存）：正在播放行的歌名/波浪/高亮统一用它
  const accent = useDominantColor(currentSong ? getCoverUrl(currentSong) : null);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [dropIdx, setDropIdx] = useState<number | null>(null);

  // 队列虚拟化：大歌单（数百首）打开/滚动不再全量渲染 DOM。
  // 拖拽只发生在可见行之间（不可见的行本来也拖不到），与虚拟化天然兼容。
  const scrollRef = useRef<HTMLDivElement | null>(null);
  // eslint-disable-next-line react-hooks/incompatible-library -- 上方 use no memo 已明确退出 React Compiler 优化。
  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 56,
    overscan: 8,
    getItemKey: (index) => `${queue[rows[index]].id}-${rows[index]}`,
  });

  const handleDragStart = useCallback((e: React.DragEvent, idx: number) => {
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", String(idx));
    setDragIdx(idx);
  }, []);

  // 拖拽到面板边缘时自动滚动（长队列把歌拖到可视区外时必备）
  const handleDragAutoScroll = useCallback((e: React.DragEvent) => {
    const el = scrollRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (e.clientY < rect.top + 44) el.scrollTop -= 8;
    else if (e.clientY > rect.bottom - 44) el.scrollTop += 8;
  }, []);

  const handleDragOver = useCallback((e: React.DragEvent, idx: number) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    handleDragAutoScroll(e);
    setDropIdx(idx);
  }, [handleDragAutoScroll]);

  const handleDragLeave = useCallback(() => {
    setDropIdx(null);
  }, []);

  // 排序逻辑（含 queueIndex 同步修正）在 store.reorderQueue 中
  const handleDrop = useCallback((e: React.DragEvent, toIdx: number) => {
    e.preventDefault();
    const fromIdx = parseInt(e.dataTransfer.getData("text/plain"));
    setDragIdx(null);
    setDropIdx(null);
    if (term || dragIdx !== fromIdx || fromIdx === toIdx) return;
    // 不可拖动付费歌曲
    if (queue[fromIdx]?.fee === 1 || queue[toIdx]?.fee === 1) return;
    reorderQueue(fromIdx, toIdx);
  }, [queue, reorderQueue, dragIdx, term]);

  const handleRemove = useCallback((e: React.MouseEvent, idx: number) => {
    e.stopPropagation();
    removeFromQueue(idx);
  }, [removeFromQueue]);

  const handleDragEnd = useCallback(() => {
    setDragIdx(null);
    setDropIdx(null);
  }, []);

  // 队列一键保存为歌单：写入 localStorage，歌单页下次打开即可看到
  const handleSaveAsPlaylist = useCallback(() => {
    if (queue.length === 0) return;
    try {
      const stored = JSON.parse(localStorage.getItem(STORAGE_KEYS.playlists) || "[]");
      const baseName = `播放队列 ${new Date().toLocaleDateString("zh-CN")}`;
      let name = baseName;
      let n = 2;
      while (stored.some((p: { name: string }) => p.name === name)) {
        name = `${baseName} (${n++})`;
      }
      stored.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        name,
        songs: queue.map((s) => ({ ...s, url: undefined })),
        createdAt: Date.now(),
      });
      localStorage.setItem(STORAGE_KEYS.playlists, JSON.stringify(stored));
      showToast(`已保存为歌单「${name}」（${queue.length} 首）`, "success");
    } catch {
      showToast("保存失败，请重试", "error");
    }
  }, [queue, showToast]);

  // Esc 关闭面板（浮在全屏播放页上层时，全屏页会先检查本面板状态、不抢这次按键）
  useEffect(() => {
    if (!showQueue) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing) return;
      if (confirmClear) setConfirmClear(false);
      else if (query) setQuery("");
      else setShowQueue(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showQueue, setShowQueue, query, confirmClear]);

  // 面板打开时自动定位到正在播放的行（大队列下不用手动翻找）
  useEffect(() => {
    if (!showQueue) return;
    const idx = usePlayerStore.getState().queueIndex;
    if (idx < 0 || idx >= queue.length) return;
    const t = setTimeout(() => {
      try {
        rowVirtualizer.scrollToIndex(idx, { align: "center" });
      } catch { /* ignore */ }
    }, 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只在面板打开时定位一次
  }, [showQueue]);

  const locate = () => {
    setQuery("");
    requestAnimationFrame(() => {
      const index = usePlayerStore.getState().queueIndex;
      if (index >= 0) rowVirtualizer.scrollToIndex(index, { align: "center" });
    });
  };

  return (
    <div className={fullPlayerOpen ? "dark" : undefined}>
      <div
        className={cn(
          "fixed right-3 w-80 max-w-[calc(100vw-1.5rem)] rounded-[26px] z-[110] flex flex-col shadow-xl overflow-hidden",
          // 全屏页上用折射玻璃（透出专辑主色），主界面保持主题玻璃
          fullPlayerOpen ? "glass-refract" : "glass"
        )}
        role="region" aria-label="播放队列"
        style={{
          top: fullPlayerOpen ? "calc(4.5rem + var(--safe-top))" : "0.75rem",
          // 悬浮播放栏顶边 92px + 12px 呼吸位
          bottom: "calc(104px + var(--safe-bottom))",
        }}
      >
      {/* 头部 */}
      <div className="flex items-center justify-between p-4 border-b border-white/10 shrink-0">
        <h3 className="font-semibold text-sm">
          播放队列
          <span className="text-muted-foreground ml-2">({queue.length})</span>
        </h3>
        <div className="flex items-center gap-1">
          {queue.length > 0 && (
            <Button
              variant="ghost"
              size="icon"
              className="cursor-pointer h-8 w-8 text-muted-foreground hover:text-foreground"
              onClick={handleSaveAsPlaylist}
              title="保存为歌单"
            >
              <Save className="h-4 w-4" />
            </Button>
          )}
          {queue.length > 0 && (
            <Button
              variant="ghost"
              size="icon"
              className="cursor-pointer h-8 w-8 text-muted-foreground hover:text-destructive"
              onClick={() => setConfirmClear(!confirmClear)}
              title="清空队列（保留正在播放）"
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            className="cursor-pointer h-8 w-8"
            aria-label="关闭播放队列"
            onClick={() => setShowQueue(false)}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {confirmClear && (
        <div className="px-4 pb-3 text-sm" role="group" aria-label="确认清空">
          保留当前歌曲，停止沿原列表续播？
          <div className="flex gap-2 mt-2 justify-end">
            <Button size="sm" variant="ghost" onClick={() => setConfirmClear(false)}>取消</Button>
            <Button size="sm" variant="destructive" onClick={() => {
              clearQueue(); setQuery(""); setConfirmClear(false);
            }}>确认清空</Button>
          </div>
        </div>
      )}
      <div className="flex items-center gap-2 px-3 pb-2">
        <label className="flex items-center gap-2 px-3 h-9 rounded-full bg-foreground/5 flex-1 min-w-0">
          <Search className="size-4 text-muted-foreground" />
          <input type="search" value={query} aria-label="搜索队列" placeholder="歌曲、歌手或专辑"
            className="text-sm min-w-0 w-full outline-none focus-visible:underline"
            onChange={(e) => { setQuery(e.target.value); scrollRef.current?.scrollTo(0, 0); }} />
        </label>
        <Button size="icon" variant="ghost" title="定位当前歌曲" aria-label="定位当前歌曲" onClick={locate}>
          <LocateFixed />
        </Button>
      </div>
      <p role="status" className="px-4 text-xs text-muted-foreground">
        {term ? `匹配 ${rows.length} 首` : `当前第 ${currentIndex + 1} 首 · 共 ${queue.length} 首`}
      </p>
      {/* 歌曲列表（虚拟化：只渲染可视区 ± overscan 的行） */}
      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto p-2"
        onWheel={(e) => e.stopPropagation()}
        onDragOver={handleDragAutoScroll}
      >
        {rows.length === 0 ? (
          <div className="flex items-center justify-center h-32 text-muted-foreground text-sm">
            {term ? "队列中没有匹配的歌曲" : "播放队列为空"}
          </div>
        ) : (
          <div style={{ height: rowVirtualizer.getTotalSize(), position: "relative" }}>
          {rowVirtualizer.getVirtualItems().map((vi) => {
            const index = rows[vi.index];
            const song = queue[index];
            const isCurrent = currentIndex === index;
            const isPaid = song.fee === 1;
            const isDragging = dragIdx === index;
            const isOver = dropIdx === index;
            // "正在播放"行统一用专辑主色（歌名/波浪/行高亮），主界面与全屏页一致
            const currentColor = accent ?? undefined;

            return (
              <div
                key={vi.key}
                ref={rowVirtualizer.measureElement}
                data-index={vi.index}
                aria-current={isCurrent ? "true" : undefined}
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  width: "100%",
                  transform: `translateY(${vi.start}px)`,
                  ...(isCurrent && currentColor
                    ? ({ "--eq-bar-color": currentColor, background: hexA(currentColor, 0.13) } as React.CSSProperties)
                    : {}),
                }}
                draggable={!isPaid && !term}
                className={cn(
                  "flex items-center gap-2 px-2 py-2 rounded-lg transition-all group",
                  isCurrent && !currentColor && "bg-primary/15",
                  isDragging && "opacity-50",
                  isOver && (index > (dragIdx ?? -1) ? "border-t-2 border-primary/50" : "border-b-2 border-primary/50"),
                  isPaid ? "cursor-not-allowed" : "cursor-pointer hover:bg-muted/30"
                )}
                onClick={() => !isPaid && playSong(song, queue)}
                onDragStart={(e) => handleDragStart(e, index)}
                onDragOver={(e) => handleDragOver(e, index)}
                onDragLeave={handleDragLeave}
                onDrop={(e) => handleDrop(e, index)}
                onDragEnd={handleDragEnd}
              >
                {/* 拖拽手柄 */}
                {!isPaid && !term && (
                  <div className="shrink-0 opacity-0 group-hover:opacity-50 transition-opacity cursor-grab active:cursor-grabbing">
                    <GripVertical className="h-3.5 w-3.5" />
                  </div>
                )}

                {/* 序号 / EQ动画 */}
                <div className="w-5 text-center shrink-0">
                  {isPaid ? (
                    <Lock className="h-3.5 w-3.5 text-muted-foreground mx-auto" />
                  ) : isCurrent ? (
                    <div className="flex items-end justify-center h-4 gap-[2px]">
                      <span className="eq-bar" style={{ height: "60%" }} />
                      <span className="eq-bar" style={{ height: "80%" }} />
                      <span className="eq-bar" style={{ height: "40%" }} />
                    </div>
                  ) : (
                    <span className="text-xs text-muted-foreground">{index + 1}</span>
                  )}
                </div>

                {/* 封面 */}
                <div className="w-8 h-8 shrink-0 rounded overflow-hidden">
                  {getCoverUrl(song) ? (
                    <img
                      src={coverImage(song, 80)} onError={fallbackCover}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      className={cn("w-full h-full object-cover", isPaid && "grayscale")}
                    />
                  ) : (
                    <div className="w-full h-full bg-muted flex items-center justify-center">
                      <Lock className="h-3 w-3 text-muted-foreground/50" />
                    </div>
                  )}
                </div>

                {/* 歌曲信息 */}
                <button type="button" aria-label={"播放队列歌曲 " + song.name} disabled={isPaid} className="min-w-0 flex-1 text-left cursor-pointer">
                  <div className="flex items-center gap-1">
                    <p
                      className={cn("text-sm truncate", isCurrent && !currentColor && "text-primary font-medium", isPaid && "text-muted-foreground")}
                      style={currentColor && isCurrent ? { color: currentColor, fontWeight: 500 } : undefined}
                    >
                      {song.name}
                    </p>
                    {isPaid && (
                      <Badge variant="outline" className="text-[9px] px-1 py-0 h-3.5 border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400 shrink-0">VIP</Badge>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground truncate">{song.artists?.map((a) => a.name).join(" / ")}</p>
                </button>

                {!isCurrent && !isPaid && (
                  <button title="下一首播放" aria-label={"下一首播放 " + song.name}
                    className="p-1.5 cursor-pointer text-muted-foreground hover:text-primary"
                    onClick={(e) => { e.stopPropagation(); playNext(song); showToast("已安排下一首播放"); }}>
                    <ListPlus className="size-4" />
                  </button>
                )}
                {/* 移除单曲（正在播放的不可移除） */}
                {!isCurrent && !isPaid && (
                  <button
                    className="shrink-0 p-1 rounded md:opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity cursor-pointer text-muted-foreground hover:text-destructive"
                    onClick={(e) => handleRemove(e, index)}
                    title="从队列移除" aria-label={"从队列移除 " + song.name}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            );
          })}
          </div>
        )}
      </div>
      </div>
    </div>
  );
}
