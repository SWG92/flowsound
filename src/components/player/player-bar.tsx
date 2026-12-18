"use client";

import { useState, useRef } from "react";
import dynamic from "next/dynamic";
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  Repeat,
  Repeat1,
  Shuffle,
  ListMusic,
  Heart,
  Loader2,
} from "lucide-react";
import { Slider } from "@/components/ui/slider";
import { Button } from "@/components/ui/button";
import { usePlayerStore } from "@/lib/store";
import { useAudioPlayer } from "@/hooks/use-player";
import type { PlayMode } from "@/lib/types";
import { cn, getCoverUrl, coverImage, fallbackCover } from "@/lib/utils";
import { PlaybackTools } from "./playback-tools";
import { SourcePicker } from "./source-picker";
import { ProgressBar } from "./progress";
import { useDominantColor } from "@/hooks/use-dominant-color";
import { useDocumentTitle } from "@/hooks/use-document-title";
import { useMediaSession } from "@/hooks/use-media-session";

const MODE_ICONS: Record<PlayMode, typeof Repeat> = {
  list: Repeat,
  single: Repeat1,
  shuffle: Shuffle,
};

const MODE_LABELS: Record<PlayMode, string> = {
  list: "列表循环",
  single: "单曲循环",
  shuffle: "随机播放",
};

const FullPlayer = dynamic(() => import("./full-player").then((m) => m.FullPlayer), { ssr: false });

export function PlayerBar() {
  // useAudioPlayer 负责把 URL/音量/倍速同步到播放器（副作用在 hook 内），
  // 进度显示与 seek 已拆分到 <ProgressBar />（自订阅，高频更新不再重渲染本组件）
  useAudioPlayer();
  const fullOpen = usePlayerStore((s) => s.showFullPlayer);
  const toggleMute = usePlayerStore((s) => s.toggleMute);
  // 歌名跑马灯：名称溢出时悬停滚动查看完整名称
  const titleRef = useRef<HTMLParagraphElement>(null);
  const [marqueeOn, setMarqueeOn] = useState(false);
  const [marqueeDelta, setMarqueeDelta] = useState(0);
  const checkMarquee = () => {
    const el = titleRef.current;
    if (!el) { setMarqueeOn(false); return; }
    const delta = el.scrollWidth - el.clientWidth;
    if (delta > 4) { setMarqueeDelta(delta); setMarqueeOn(true); } else { setMarqueeOn(false); }
  };
  // 启用系统媒体控制（锁屏/通知中心）
  useMediaSession();
  // 标签页标题显示当前歌曲
  useDocumentTitle();

  // 字段级订阅：收藏/主题/队列数据等无关切片变化不再引发播放栏重渲染
  const currentSong = usePlayerStore((s) => s.currentSong);
  // 专辑主色（共享取色缓存）：封面播放光环用它，与全屏页同一色彩体系
  const accent = useDominantColor(currentSong ? getCoverUrl(currentSong) : null);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const volume = usePlayerStore((s) => s.volume);
  const playMode = usePlayerStore((s) => s.playMode);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const setVolume = usePlayerStore((s) => s.setVolume);
  const setPlayMode = usePlayerStore((s) => s.setPlayMode);
  const nextSong = usePlayerStore((s) => s.nextSong);
  const prevSong = usePlayerStore((s) => s.prevSong);
  const toggleFavorite = usePlayerStore((s) => s.toggleFavorite);
  const setShowQueue = usePlayerStore((s) => s.setShowQueue);
  const queueLength = usePlayerStore((s) => s.queue.length);
  const showQueue = usePlayerStore((s) => s.showQueue);
  const isLoading = usePlayerStore((s) => s.isLoading);
  const setShowFullPlayer = usePlayerStore((s) => s.setShowFullPlayer);
  // 收藏用派生布尔：只在"当前歌曲是否已收藏"翻转时重渲染
  const isCurrentFavorite = usePlayerStore((s) => (s.currentSong ? s.favorites.includes(s.currentSong.id) : false));


  const ModeIcon = MODE_ICONS[playMode];

  const cyclePlayMode = () => {
    const modes: PlayMode[] = ["list", "single", "shuffle"];
    const idx = modes.indexOf(playMode);
    setPlayMode(modes[(idx + 1) % modes.length]);
  };

  // 网页端待机态：没有播放过歌曲时也常驻栏（否则底部 92px 预留区是一段空白）；
  if (!currentSong && !isLoading) {
    return (
      <div
        role="region" aria-label="播放控制"
        className="fixed left-2 right-2 md:left-3 md:right-3 h-16 md:h-20 glass-bar rounded-[24px] z-50 flex items-center px-2 sm:px-3 md:px-5 gap-1 sm:gap-2 lg:gap-4"
        style={{ bottom: "calc(12px + var(--safe-bottom))" }}
      >
        <div className="flex items-center gap-2 md:gap-3 min-w-0 flex-1">
          <div className="w-10 h-10 md:w-11 md:h-11 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0"><ListMusic className="size-5" /></div>
          <div className="min-w-0">
            <p className="text-sm text-muted-foreground truncate">还没有播放歌曲</p>
            <p className="text-xs text-muted-foreground/70 truncate">去「发现音乐」挑一首开始吧</p>
          </div>
        </div>
        <div className="flex items-center gap-1 md:gap-2 shrink-0 justify-end w-auto lg:w-72">
          <Button variant="ghost" size="icon" className="cursor-pointer h-8 w-8 inline-flex" onClick={toggleMute} title={volume > 0 ? "静音" : "取消静音"}>
            {volume > 0 ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
          </Button>
          <Slider
            aria-label="音量"
            value={[volume]}
            max={1}
            step={0.01}
            onValueChange={(val) => setVolume(Array.isArray(val) ? val[0] : val)}
            className="hidden lg:block max-w-32"
          />
        </div>
      </div>
    );
  }

  const coverUrl = getCoverUrl(currentSong);

  return (
    <>
      <div
        role="region" aria-label="播放控制"
        className="fixed left-2 right-2 md:left-3 md:right-3 h-16 md:h-20 glass-bar rounded-[24px] z-50 flex items-center px-2 sm:px-3 md:px-5 gap-1 sm:gap-2 lg:gap-4"
        style={{ bottom: "calc(12px + var(--safe-bottom))" }}
      >
        {/* 歌曲信息 + 封面 */}
        <div className="flex items-center gap-2 md:gap-3 min-w-0 flex-1 sm:flex-none sm:w-44 lg:w-60">
          <button aria-label="展开播放器"
            className={cn(
              "size-10 sm:size-12 rounded-xl overflow-hidden shrink-0 cursor-pointer",
              isPlaying && "playing-glow"
            )}
            style={{ "--glow-color": accent ?? undefined } as React.CSSProperties}
            onClick={() => setShowFullPlayer(true)}
          >
            {coverUrl ? (
              <img src={coverImage(currentSong ?? undefined, 100)} onError={fallbackCover} alt="" className="w-full h-full object-cover" />
            ) : (
              <div className="w-full h-full bg-muted flex items-center justify-center">
                <ListMusic className="h-5 w-5 text-muted-foreground" />
              </div>
            )}
          </button>

          <div className="min-w-0 flex-1">
            <p
              ref={titleRef}
              className={cn("text-sm font-medium truncate cursor-pointer hover:underline", marqueeOn && "title-marquee")}
              style={marqueeOn ? ({ "--mq-delta": `-${marqueeDelta}px` } as React.CSSProperties) : undefined}
              onMouseEnter={checkMarquee}
              onClick={() => setShowFullPlayer(true)}
            >
              {currentSong?.name || "加载中..."}
            </p>
            <div className="flex items-center gap-1 text-xs text-muted-foreground">
              <SourcePicker />
              <span className="truncate">{currentSong?.artists?.map((a) => a.name).join(" / ")}</span>
            </div>
          </div>

          <Button variant="ghost" size="icon" className="shrink-0 cursor-pointer h-8 w-8 hidden sm:inline-flex" aria-label={isCurrentFavorite ? "取消收藏当前歌曲" : "收藏当前歌曲"} onClick={() => currentSong && toggleFavorite(currentSong)}>
            <Heart className={cn("h-4 w-4", currentSong && isCurrentFavorite && "fill-red-500 text-red-500")} />
          </Button>
        </div>

        {/* 中间控制区：控制行居中 + 进度条行在下（原先的居中两行版） */}
        <div className="flex-none sm:flex-1 flex flex-col items-center gap-1 max-w-3xl mx-auto">
          <div className="flex items-center justify-center gap-1 w-full">
            <Button variant="ghost" size="icon" className="cursor-pointer h-8 w-8 hidden sm:inline-flex" onClick={cyclePlayMode} title={MODE_LABELS[playMode]}>
              <ModeIcon className="h-4 w-4" />
            </Button>
            <Button variant="ghost" size="icon" className="cursor-pointer h-8 w-8" aria-label="上一首" onClick={() => prevSong()} disabled={isLoading}>
              <SkipBack className="h-4 w-4" />
            </Button>
            <Button size="icon" className="rounded-full cursor-pointer w-9 h-9 mx-0.5" onClick={togglePlay} aria-label={isLoading ? "取消加载" : isPlaying ? "暂停" : "播放"}>
              {isLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 ml-0.5" />}
            </Button>
            <Button variant="ghost" size="icon" className="cursor-pointer h-8 w-8" aria-label="下一首" onClick={() => nextSong()} disabled={isLoading}>
              <SkipForward className="h-4 w-4" />
            </Button>
          </div>

          {/* 进度条行（自订阅组件：进度更新只重渲染进度条本身） */}
          <ProgressBar />
        </div>

        {/* 右侧：音质 + 倍速 + 定时 + 队列 + 音量 */}
        <div className="flex items-center gap-1 md:gap-2 shrink-0 justify-end w-auto lg:w-72">
          <PlaybackTools />
          {/* 播放队列 */}
          <Button variant="ghost" size="icon" className="relative cursor-pointer h-8 w-8" aria-expanded={showQueue} aria-label="播放队列" onClick={() => setShowQueue(!showQueue)} title="播放队列">
            <ListMusic className="h-4 w-4" />
            {queueLength > 1 && (
              <span aria-hidden="true" className="absolute -top-1 -right-0.5 min-w-3 px-0.5 bg-primary text-primary-foreground text-[9px] leading-3 tabular-nums rounded-full">
                {queueLength > 99 ? "99+" : queueLength}
              </span>
            )}
          </Button>

          {/* 音量 */}
          <Button variant="ghost" size="icon" className="cursor-pointer h-8 w-8 hidden sm:inline-flex" onClick={toggleMute} title={volume > 0 ? "静音" : "取消静音"}>
            {volume > 0 ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
          </Button>
          <Slider
            aria-label="音量"
            value={[volume]}
            max={1}
            step={0.01}
            onValueChange={(val) => setVolume(Array.isArray(val) ? val[0] : val)}
            className="hidden lg:block w-20"
          />
        </div>
      </div>

      {/* 全屏播放页 */}
      {fullOpen && <FullPlayer />}
    </>
  );
}
