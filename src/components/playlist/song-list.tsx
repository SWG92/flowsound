"use client";

import { useState, useMemo, useRef, useCallback } from "react";
import { useRouter } from "next/navigation";
import {
  Play, Heart, Clock, Loader2, Lock, MoreHorizontal,
  ListPlus, ListEnd, ListMinus, Info, Share2, UserRound, Disc3, Ban, Download, MessageCircle
} from "lucide-react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { usePlayerStore } from "@/lib/store";
import dynamic from "next/dynamic";
import { getSongUrl } from "@/lib/api";
import { downloadSong } from "@/lib/download";
import { useToast } from "@/components/ui/toast";
import type { Song } from "@/lib/types";
import { cn, getCoverUrl, coverImage, fallbackCover } from "@/lib/utils";
import { getPlayCount, playableSongs, readBlacklist, songKey, type PlayCounts } from "@/lib/song-list";
import { scheduleDesktopLibrarySave } from "@/lib/desktop-library";
import { PLATFORMS } from "@/lib/platforms/types";
import { AddToPlaylist } from "./add-to-playlist";
import { useDominantColor } from "@/hooks/use-dominant-color";

const SongInfoDialog = dynamic(() => import("@/components/player/song-info").then((m) => m.SongInfoDialog));
const ShareDialog = dynamic(() => import("@/components/player/share-dialog").then((m) => m.ShareDialog));
const CommentsDialog = dynamic(() => import("@/components/player/comments-dialog").then((m) => m.CommentsDialog));

const ROW_HEIGHT = 56; // 每行固定高度

function gridColumns(showAlbum: boolean) {
  return cn(
    "grid grid-cols-[1.5rem_2.5rem_minmax(0,1fr)_2.25rem_2rem] gap-1.5 px-2 md:gap-3 md:px-4",
    showAlbum
      ? "md:grid-cols-[2.5rem_2.5rem_minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,0.9fr)_5rem_2rem]"
      : "md:grid-cols-[2.5rem_2.5rem_minmax(0,1.3fr)_minmax(0,1fr)_5rem_2rem]"
  );
}

function formatDuration(ms: number | undefined): string {
  if (typeof ms !== "number" || isNaN(ms) || ms < 0) return "--:--";
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return `${m}:${sec.toString().padStart(2, "0")}`;
}

interface SongListProps {
  selection?: { keys: Set<string>; toggle: (song: Song) => void };
  counts?: PlayCounts;
  songs: Song[];
  showIndex?: boolean;
  showAlbum?: boolean;
  showPlatform?: boolean;
  /** 启用虚拟滚动（大列表推荐） */
  virtual?: boolean;
  /** 虚拟滚动容器最大高度，默认填充父容器 */
  maxHeight?: string;
  /** 填充模式：列表撑满父容器剩余高度（页面 flex 布局，页面自身不滚动，仅列表内滚动） */
  fill?: boolean;
  /** 列表滚动到底部附近时触发（用于无限滚动加载下一页） */
  onEndReached?: () => void;
  /** 距离底部多少像素触发 onEndReached，默认 240 */
  endReachedThreshold?: number;
  /** 传入后菜单显示"从歌单移除"（歌单详情页上下文） */
  playlistId?: string;
  /** 从歌单移除歌曲后的回调（由父页面更新并持久化） */
  onRemoveFromPlaylist?: (song: Song) => void;
  /** 歌单内拖拽排序回调（传入后行可拖拽，虚拟列表） */
  onReorder?: (from: number, to: number) => void;
}

function SongRow({
  selection,
  count,
  song,
  index,
  isCurrent,
  isPlaying,
  isLoading,
  isPaid,
  isFav,
  accent,
  showIndex,
  showAlbum,
  showPlatform,
  onPlay,
  onToggleFav,
  onMenu,
}: {
  selection?: SongListProps["selection"];
  count?: number;
  song: Song;
  index: number;
  isCurrent: boolean;
  isPlaying: boolean;
  isLoading: boolean;
  isPaid: boolean;
  isFav: boolean;
  accent?: string | null;
  showIndex: boolean;
  showAlbum: boolean;
  showPlatform: boolean;
  onPlay: () => void;
  onToggleFav: () => void;
  onMenu: () => void;
}) {
  const platform = PLATFORMS[song.platform || "netease"];

  return (
    <div
      className={cn(
        gridColumns(showAlbum),
        "py-2 rounded-lg song-row group items-center",
        (selection ? selection.keys.has(songKey(song)) : isCurrent) && "track-selected bg-primary/10",
        isPaid ? "cursor-not-allowed" : "cursor-pointer"
      )}
      style={{ height: ROW_HEIGHT }}
      // 桌面双击播放（防误触）；触屏设备单击播放（移动端没有 hover，
      // 行内 Play 按钮依赖 hover 显示，双击在手机上也不顺手 —— 主流 App 均为单击）
      onDoubleClick={(e) => {
        if (!selection && !(e.target as Element).closest("button") && !window.matchMedia("(pointer: coarse)").matches) onPlay();
      }}
      onClick={() => {
        if (selection) selection.toggle(song);
        else if (window.matchMedia("(pointer: coarse)").matches) onPlay();
      }}
      // 右键打开"更多"菜单（网易云/QQ 音乐标准交互；黑名单页文案即指此路径）
      onContextMenu={(e) => {
        e.preventDefault();
        onMenu();
      }}
    >
      {selection ? (
        <input type="checkbox" aria-label={`选择 ${song.name}`} checked={selection.keys.has(songKey(song))}
          className="size-4 justify-self-center accent-primary cursor-pointer"
          onClick={(e) => e.stopPropagation()} onChange={() => selection.toggle(song)} />
      ) : (
        <button type="button" disabled={isPaid} aria-label={`播放 ${song.name}`}
          className="flex items-center justify-center h-9 rounded-lg cursor-pointer"
          onClick={(e) => { e.stopPropagation(); onPlay(); }}>
          {isCurrent && isLoading ? (
            <Loader2 className="h-4 w-4 animate-spin text-primary" />
          ) : isCurrent && isPlaying ? (
            <div className="flex items-end h-4 gap-[2px]" style={{ "--eq-bar-color": accent ?? undefined } as React.CSSProperties}>
              <span className="eq-bar" style={{ height: "60%" }} />
              <span className="eq-bar" style={{ height: "80%" }} />
              <span className="eq-bar" style={{ height: "40%" }} />
            </div>
          ) : isPaid ? (
            <Lock className="h-3.5 w-3.5 text-muted-foreground" />
          ) : (
            <>
              <span className="text-sm text-muted-foreground group-hover:hidden group-focus-within:hidden">
                {showIndex ? index + 1 : ""}
              </span>
              <Play
                className="h-4 w-4 text-primary hidden group-hover:block group-focus-within:block cursor-pointer"
              />
            </>
          )}
        </button>
      )}

      <img src={coverImage(song, 80)} alt="" onError={fallbackCover}
        className="size-10 rounded-[10px] object-cover bg-primary/10" loading="lazy" decoding="async" />

      {/* 歌名（宽屏独立成列，小屏叠歌手副行） */}
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <p className={cn("text-sm truncate", isCurrent && "text-primary font-medium", isPaid && "text-muted-foreground")}>{song.name}</p>
          {count !== undefined && <span className="text-xs text-muted-foreground shrink-0 tabular-nums">{count} 次</span>}
          {count === undefined && showPlatform && platform && (
            <span className="text-[10px] leading-4 rounded px-1 shrink-0 bg-foreground/5 text-muted-foreground">
              {platform.name}
            </span>
          )}
          {isPaid && <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-4 border-amber-500/50 bg-amber-500/10 text-amber-600 dark:text-amber-400 shrink-0">VIP</Badge>}
        </div>
        <p className="text-xs text-muted-foreground truncate md:hidden">{song.artists?.map((a) => a.name).join(" / ")}</p>
      </div>

      {/* 歌手（独立列，宽屏显示） */}
      <div className="min-w-0 hidden md:block">
        <p className="text-sm text-muted-foreground truncate">{song.artists?.map((a) => a.name).join(" / ")}</p>
      </div>

      {/* 专辑（压缩列宽） */}
      {showAlbum && (
        <div className="min-w-0 hidden md:block">
          <p className="text-sm text-muted-foreground truncate">{song.album?.name}</p>
        </div>
      )}

      {/* 时长 */}
      <div className="flex items-center justify-end md:gap-2">
        <button aria-label={`${isFav ? "取消收藏" : "收藏"} ${song.name}`} aria-pressed={isFav}
          className="size-8 rounded-full flex items-center justify-center hover:bg-primary/10 cursor-pointer shrink-0"
          onClick={(e) => { e.stopPropagation(); onToggleFav(); }}>
          <Heart className={cn("size-4 transition-colors", isFav ? "fill-rose-500 text-rose-500" : "text-muted-foreground/70")} />
        </button>
        <span className="hidden md:block text-xs text-muted-foreground tabular-nums">{formatDuration(song.duration)}</span>
      </div>

      {/* 更多 */}
      <div className="flex items-center justify-center">
        <Button
          variant="ghost"
          size="icon"
          aria-label={`更多操作 ${song.name}`}
          className="size-8 text-muted-foreground cursor-pointer"
          onClick={(e) => { e.stopPropagation(); onMenu(); }}
        >
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}

export function SongList({ songs, selection, counts, showIndex = true, showAlbum = true, showPlatform = false, virtual = false, fill = false, maxHeight, onEndReached, endReachedThreshold = 240, playlistId, onRemoveFromPlaylist, onReorder }: SongListProps) {
  "use no memo"; // TanStack Virtual 的可见行基于可变实例，必须在每次滚动后重新读取。
  const router = useRouter();
  // 字段级订阅：currentTime 等高频切片变化不再引发整个列表重渲染
  const currentSong = usePlayerStore((s) => s.currentSong);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const isLoading = usePlayerStore((s) => s.isLoading);
  const playSong = usePlayerStore((s) => s.playSong);
  const playNext = usePlayerStore((s) => s.playNext);
  const toggleFavorite = usePlayerStore((s) => s.toggleFavorite);
  // 收藏集合按平台与原生 ID 组合键订阅（引用仅在收藏变化时更新），避免跨平台撞号
  const favoriteKeys = usePlayerStore((s) => s.favoriteKeys);
  const favoriteSet = useMemo(() => new Set(favoriteKeys), [favoriteKeys]);
  const isFavorite = useCallback((song: Song) => favoriteSet.has(songKey(song)), [favoriteSet]);
  // 专辑主色（共享取色缓存）：正在播放行的波浪条用它，与全屏页同一色彩体系
  const accent = useDominantColor(currentSong ? getCoverUrl(currentSong) : null);
  const { showToast } = useToast();

  const [menuSong, setMenuSong] = useState<Song | null>(null);
  const [adding, setAdding] = useState<Song | null>(null);
  const [infoSong, setInfoSong] = useState<Song | null>(null);
  const [shareSong, setShareSong] = useState<Song | null>(null);
  const [commentsSong, setCommentsSong] = useState<Song | null>(null);
  const blacklist = usePlayerStore((s) => s.blacklist);
  const scrollRef = useRef<HTMLDivElement>(null);

  // 过滤黑名单与 VIP 歌（VIP 匿名取不到址；专辑/歌手接口直连上游不过适配器过滤，
  // 收藏/历史等本地数据里也可能存有旧 VIP 条目，这里统一兜底）
  const filteredSongs = useMemo(
    () => playableSongs(songs, blacklist),
    [songs, blacklist]
  );

  // 歌单内拖拽排序（仅歌单详情上下文提供 onReorder 时启用，虚拟列表分支）
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);
  const dragHandlers = (i: number) =>
    onReorder
      ? {
          draggable: true,
          onDragStart: () => setDragFrom(i),
          onDragOver: (e: React.DragEvent) => {
            e.preventDefault();
            if (dragOver !== i) setDragOver(i);
          },
          onDrop: (e: React.DragEvent) => {
            e.preventDefault();
            if (dragFrom !== null && dragFrom !== i) {
              // 虚拟行号已过滤黑名单与 VIP，拖动的原始位置可能不同。
              const from = songs.indexOf(filteredSongs[dragFrom]);
              const to = songs.indexOf(filteredSongs[i]);
              if (from >= 0 && to >= 0) onReorder(from, to);
            }
            setDragFrom(null);
            setDragOver(null);
          },
          onDragEnd: () => {
            setDragFrom(null);
            setDragOver(null);
          },
        }
      : {};

  // 虚拟滚动
  // eslint-disable-next-line react-hooks/incompatible-library -- 上方 use no memo 已明确退出 React Compiler 优化。
  const virtualizer = useVirtualizer({
    count: filteredSongs.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 10,
    enabled: virtual,
  });

  const handlePlay = (song: Song) => {
    if (song.fee === 1) return;
    // 单曲播放：队列只放这一首；来源列表 = 当前页面列表，
    // 队列播完后沿它顺序连播（如热歌榜点一首，播完自动接榜单下一首）
    playSong(song, [song], filteredSongs);
  };

  const addToBlacklist = (song: Song) => {
    try {
      const saved: Song[] = JSON.parse(localStorage.getItem("flowsound_blacklist_songs") || "[]");
      const key = songKey(song);
      const ids = [...new Set([...readBlacklist().filter((id) => id !== song.id), key])];
      // 先保存详情，防止配额不足时产生无法在管理页解除的隐藏条目。
      if (!saved.some((s) => songKey(s) === key)) {
        const clean = { ...song };
        delete clean.url;
        localStorage.setItem("flowsound_blacklist_songs", JSON.stringify([...saved, clean]));
      }
      localStorage.setItem("flowsound_blacklist", JSON.stringify(ids));
      usePlayerStore.setState({ blacklist: ids });
      scheduleDesktopLibrarySave();
      setMenuSong(null);
      showToast("已加入黑名单");
    } catch { showToast("未能保存黑名单", "error"); }
  };

  const menuItems = [
    {
      icon: ListEnd, label: "下一首播放",
      onClick: () => { if (menuSong) { playNext(menuSong); showToast("已加入下一首播放"); } setMenuSong(null); },
    },
    { icon: ListPlus, label: "添加到歌单", onClick: () => { setAdding(menuSong); setMenuSong(null); } },
    ...(playlistId && onRemoveFromPlaylist
      ? [{
          icon: ListMinus as typeof ListPlus,
          label: "从歌单移除",
          onClick: () => { if (menuSong) onRemoveFromPlaylist(menuSong); setMenuSong(null); },
        }]
      : []),
    {
      icon: Heart,
      label: menuSong && isFavorite(menuSong) ? "取消收藏" : "收藏",
      onClick: () => { if (menuSong) toggleFavorite(menuSong); setMenuSong(null); },
    },
    {
      icon: Download, label: "下载",
      onClick: async () => {
        if (!menuSong) return;
        try {
          const songUrl = await getSongUrl(menuSong.id, undefined, menuSong.platform, menuSong.platformId);
          if (songUrl) {
            const name = `${menuSong.name} - ${menuSong.artists?.map((a) => a.name).join(", ")}.mp3`;
            if (!await downloadSong(songUrl, name)) showToast("当前音源无法下载", "warning");
          } else {
            showToast("暂无可用音源", "warning");
          }
        } catch { showToast("下载失败，请稍后重试", "error"); }
        setMenuSong(null);
      },
    },
    { icon: MessageCircle, label: "查看评论", onClick: () => { setCommentsSong(menuSong); setMenuSong(null); } },
    { icon: Info, label: "歌曲信息", onClick: () => { setInfoSong(menuSong); setMenuSong(null); } },
    { icon: Share2, label: "分享", onClick: () => { setShareSong(menuSong); setMenuSong(null); } },
    {
      icon: UserRound, label: "查看歌手",
      disabled: (!!menuSong?.platform && menuSong.platform !== "netease") || !menuSong?.artists?.[0]?.id || menuSong.artists[0].id === 0,
      onClick: () => {
        if (menuSong?.artists?.[0]?.id && menuSong.artists[0].id !== 0) router.push(`/artist/${menuSong.artists[0].id}`);
        setMenuSong(null);
      },
    },
    {
      icon: Disc3, label: "查看专辑",
      disabled: (!!menuSong?.platform && menuSong.platform !== "netease") || !menuSong?.album?.id || menuSong.album.id === 0,
      onClick: () => {
        if (menuSong?.album?.id && menuSong.album.id !== 0) router.push(`/album/${menuSong.album.id}`);
        setMenuSong(null);
      },
    },
    { icon: Ban, label: "加入黑名单", onClick: () => { if (menuSong) addToBlacklist(menuSong); }, destructive: true },
  ];

  const renderRow = (song: Song, index: number) => (
    <SongRow
      key={songKey(song)}
      song={song}
      index={index}
      selection={selection}
      count={counts ? getPlayCount(counts, song) : undefined}
      isCurrent={!!currentSong && songKey(currentSong) === songKey(song)}
      isPlaying={isPlaying}
      isLoading={isLoading}
      isPaid={song.fee === 1}
      isFav={isFavorite(song)}
      accent={accent}
      showIndex={showIndex}
      showAlbum={showAlbum}
      showPlatform={showPlatform}
      onPlay={() => handlePlay(song)}
      onToggleFav={() => toggleFavorite(song)}
      onMenu={() => setMenuSong(song)}
    />
  );

  return (
    <>
      {/* fill 模式：根容器撑满父级并纵向 flex——表头固定，滚动区吃掉剩余高度，
          否则 h-full 链在 auto 高度的根节点上断裂，退化为整页滚动 */}
      <div className={cn(fill ? "flex h-full min-h-0 flex-col" : "space-y-1")}>
        {/* 列表玻璃卡片：与页面头部区分隔、提升识别度——仅边框，不压暗页面 */}
        <div
          className={cn(
            "track-surface rounded-2xl border border-border/40 overflow-hidden",
            fill && "flex-1 min-h-0 flex flex-col"
          )}
        >
          {/* 表头（卡片内固定 + 底分隔线） */}
          <div className={cn(gridColumns(showAlbum), "track-heading shrink-0 py-2 text-xs text-muted-foreground uppercase tracking-wider border-b border-border/30")}>
            <div className="text-center">#</div>
            <div />
            <div>歌曲</div>
            <div className="hidden md:block">歌手</div>
            {showAlbum && <div className="hidden md:block">专辑</div>}
            <div className="text-right"><Clock className="h-3 w-3 hidden md:inline" aria-label="时长" /></div>
            <div />
          </div>

          {/* 歌曲列表（fill 模式：撑满父容器剩余高度，页面自身不滚动） */}
          {!filteredSongs.length ? (
            <p role="status" className="text-center py-10 text-muted-foreground text-sm">暂无可播放歌曲</p>
          ) : virtual ? (
            <div
              ref={scrollRef}
              className={cn("overflow-y-auto scrollbar-hide", fill && "flex-1 min-h-0")}
              style={fill ? undefined : { maxHeight: maxHeight || "max(12rem, calc(100dvh - 320px))" }}
              // 无限滚动必须挂在列表自身的滚动上：虚拟列表有自己的滚动条，
              // 页面几乎不滚动，若把哨兵放在页面流里会一直停在视口内、把全部页一次加载完
              onScroll={
                onEndReached
                  ? () => {
                      const el = scrollRef.current;
                      if (!el) return;
                      if (el.scrollHeight - el.scrollTop - el.clientHeight < endReachedThreshold) {
                        onEndReached();
                      }
                    }
                  : undefined
              }
            >
              <div
                style={{
                  height: virtualizer.getTotalSize(),
                  width: "100%",
                  position: "relative",
                }}
              >
                {virtualizer.getVirtualItems().map((vItem) => {
                  const song = filteredSongs[vItem.index];
                  const drag = dragHandlers(vItem.index);
                  return (
                    <div
                      key={songKey(song)}
                      style={{
                        position: "absolute",
                        top: 0,
                        left: 0,
                        width: "100%",
                        transform: `translateY(${vItem.start}px)`,
                      }}
                      {...drag}
                      className={cn(
                        dragFrom === vItem.index && "opacity-40",
                        dragOver === vItem.index && dragFrom !== null && dragFrom !== vItem.index && "ring-1 ring-primary/60 rounded-lg"
                      )}
                    >
                      {renderRow(song, vItem.index)}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="py-1">
              {filteredSongs.map((song, index) => renderRow(song, index))}
            </div>
          )}
        </div>
      </div>

      {/* 操作菜单 */}
      <Dialog open={!!menuSong} onOpenChange={() => setMenuSong(null)}>
        <DialogContent className="glass">
          <DialogHeader>
            <DialogTitle className="pr-8 break-words">{menuSong?.name}</DialogTitle>
          </DialogHeader>
          <p className="text-xs text-muted-foreground mb-2">
            {menuSong?.artists?.map((a) => a.name).join(" / ")}
          </p>
          <div className="space-y-1">
            {menuItems.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.label}
                  className={cn(
                    "flex items-center gap-3 w-full px-3 py-2.5 rounded-lg text-sm transition-colors cursor-pointer",
                    "disabled" in item && item.disabled ? "opacity-40 cursor-not-allowed" : "hover:bg-muted/50",
                    "destructive" in item && item.destructive && "text-destructive hover:bg-destructive/10"
                  )}
                  disabled={"disabled" in item && item.disabled}
                  onClick={() => !("disabled" in item && item.disabled) && item.onClick()}
                >
                  <Icon className="h-4 w-4 text-muted-foreground" />
                  {item.label}
                </button>
              );
            })}
          </div>
        </DialogContent>
      </Dialog>

      {adding && <AddToPlaylist songs={[adding]} onClose={() => setAdding(null)} />}
      {infoSong && <SongInfoDialog song={infoSong} open onOpenChange={() => setInfoSong(null)} />}
      {shareSong && <ShareDialog song={shareSong} open onOpenChange={() => setShareSong(null)} />}
      {commentsSong && <CommentsDialog song={commentsSong} open onOpenChange={() => setCommentsSong(null)} />}
    </>
  );
}
