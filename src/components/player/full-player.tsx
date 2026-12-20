"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import { ChevronDown, ListMusic, Heart, Loader2, MessageCircle, Pause, Play, Repeat, Repeat1, SkipBack, SkipForward, Shuffle } from "lucide-react";
import { usePlayerStore } from "@/lib/store";
import { SyncedLyrics } from "./synced-lyrics";
import { songKey } from "@/lib/song-list";
import { cn, coverImage, fallbackCover, getCoverUrl } from "@/lib/utils";
import { ProgressFill } from "./progress";
import { SourcePicker } from "./source-picker";
import { VisualizerBars } from "./visualizer-bars";
import { useDominantColor } from "@/hooks/use-dominant-color";
import type { PlayMode } from "@/lib/types";

// 声浪流场：懒加载（首次展开全屏页才拉取 chunk），纯 WebGL 单 pass
const CommentsDialog = dynamic(() => import("./comments-dialog").then((m) => m.CommentsDialog));
const FlowCanvas = dynamic(() => import("./flow-canvas"), { ssr: false });

const wideStage = "(min-width: 850px) and (min-height: 570px)";
function watchStage(update: () => void) {
  const query = window.matchMedia(wideStage);
  query.addEventListener("change", update);
  return () => query.removeEventListener("change", update);
}

/**
 * 全屏播放页（iOS 风格）：点播放栏封面/歌名展开。
 * 背景 = 当前封面高斯模糊放大；中部大封面与歌词；底部完整控制区。
 * 点击收起按钮或按 Esc 返回。
 */
export function FullPlayer() {
  const fullOpen = usePlayerStore((s) => s.showFullPlayer);
  const queueOpen = usePlayerStore((s) => s.showQueue);
  const setQueueOpen = usePlayerStore((s) => s.setShowQueue);
  const setFullOpen = usePlayerStore((s) => s.setShowFullPlayer);
  // 字段级订阅：收藏状态用派生布尔（只在收藏与否翻转时重渲染），
  // 音量/队列等其他切片变化不再引发全屏页重渲染；
  // 进度显示已拆到 <ProgressFill />（自订阅，250ms 更新不再重渲染本组件）
  const currentSong = usePlayerStore((s) => s.currentSong);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const isLoading = usePlayerStore((s) => s.isLoading);
  const lyrics = usePlayerStore((s) => s.lyrics);
  const playMode = usePlayerStore((s) => s.playMode);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const nextSong = usePlayerStore((s) => s.nextSong);
  const prevSong = usePlayerStore((s) => s.prevSong);
  const setPlayMode = usePlayerStore((s) => s.setPlayMode);
  // 歌词翻译显示开关（持久化，歌词弹窗/悬浮窗同源）
  const lyricTrans = usePlayerStore((s) => s.lyricTrans);
  const setLyricTrans = usePlayerStore((s) => s.setLyricTrans);
  // 当前歌词是否含译文（决定"译"按钮是否显示）
  const hasTrans = lyrics.some((l) => l.transText);
  const toggleFavorite = usePlayerStore((s) => s.toggleFavorite);
  const fav = usePlayerStore((s) => (s.currentSong ? s.favoriteKeys.includes(songKey(s.currentSong)) : false));

  // 专辑主色（Material You 式动态取色）：浸染背景与控制元素，失败降级为原配色。
  // hook 必须在 early return 之前调用（React 规则）
  const accent = useDominantColor(fullOpen ? getCoverUrl(currentSong) : null);

  const [preferLyrics, setShowLyricsView] = useState(true);
  const wide = useSyncExternalStore(watchStage, () => window.matchMedia(wideStage).matches, () => false);
  const showLyricsView = lyrics.length > 0 && (wide || preferLyrics);
  const [showComments, setShowComments] = useState(false);
  // 模式切换浮标：切换后短暂显示模式名（list/single 共用循环图标，需文字区分）
  const [modeTip, setModeTip] = useState(false);
  const modeTipTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 下滑关闭手势（iOS 风格）
  const [dragY, setDragY] = useState(0);
  // 3 秒无操作隐藏控制区（沉浸歌词模式，触摸恢复）
  const [controlsVisible, setControlsVisible] = useState(true);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  // 3 秒无操作自动隐藏控制区；触摸/移动鼠标恢复，悬停在控制区上时保持显示
  const pokeControls = () => {
    setControlsVisible(true);
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    hideTimerRef.current = setTimeout(() => {
      if (!document.querySelector(".immersive .transport:hover, .immersive .transport:focus-within")) setControlsVisible(false);
    }, 3000);
  };
  // 悬停在控制区上时取消隐藏计时（移出后重新计时）
  const holdControls = () => {
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
  };
  useEffect(() => {
    if (!fullOpen) return;
    // 延后一拍启动计时器，避免同步 setState 告警
    const t = setTimeout(() => pokeControls(), 0);
    return () => {
      clearTimeout(t);
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    };
  }, [fullOpen, currentSong?.id]);

  // Esc 收起；队列面板浮在本页上层时优先让队列响应（它关闭后再次 Esc 才收起本页）
  useEffect(() => {
    if (!fullOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !showComments && !document.querySelector('[role="dialog"]') && !usePlayerStore.getState().showQueue) setFullOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fullOpen, setFullOpen, showComments]);

  // 播放模式：三态图标（单曲循环用 Repeat1 与列表循环区分）+ 切换浮标提示
  const MODE_META: Record<PlayMode, { label: string; Icon: typeof Repeat }> = {
    list: { label: "列表循环", Icon: Repeat },
    single: { label: "单曲循环", Icon: Repeat1 },
    shuffle: { label: "随机播放", Icon: Shuffle },
  };
  const ModeIcon = MODE_META[playMode].Icon;

  const cyclePlayMode = () => {
    const modes: PlayMode[] = ["list", "single", "shuffle"];
    const next = modes[(modes.indexOf(playMode) + 1) % modes.length];
    setPlayMode(next);
    setModeTip(true);
    if (modeTipTimer.current) clearTimeout(modeTipTimer.current);
    modeTipTimer.current = setTimeout(() => setModeTip(false), 1200);
  };
  useEffect(() => {
    return () => {
      if (modeTipTimer.current) clearTimeout(modeTipTimer.current);
    };
  }, []);

  // 触摸手势：下滑关闭（iOS 风格）+ 左右滑切歌（网易云/QQ 音乐式）。
  // 轴向判定：首个显著位移方向锁定本次手势的轴，两手势互不干扰
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const touchAxisRef = useRef<"x" | "y" | null>(null);

  const onTouchStart = (e: React.TouchEvent) => {
    // 拖动进度条不应触发左右切歌，手动翻歌词不应触发下滑关闭。
    const target = e.target as Element;
    if (e.touches.length !== 1 || target.closest('button,[data-slot="slider"]')) {
      pokeControls();
      touchStartRef.current = null;
      return;
    }
    touchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    touchAxisRef.current = null;
    pokeControls();
  };
  const onTouchMove = (e: React.TouchEvent) => {
    pokeControls();
    if (!touchStartRef.current) return;
    const dx = e.touches[0].clientX - touchStartRef.current.x;
    const dy = e.touches[0].clientY - touchStartRef.current.y;
    if (!touchAxisRef.current) {
      if (Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy)) touchAxisRef.current = "x";
      else if (Math.abs(dy) > 14) touchAxisRef.current = "y";
    }
    if (touchAxisRef.current === "y" && !containerRef.current?.contains(e.target as Node)) setDragY(Math.max(0, dy));
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    const start = touchStartRef.current;
    if (touchAxisRef.current === "x" && start) {
      const dx = e.changedTouches[0].clientX - start.x;
      if (dx < -60) nextSong();
      else if (dx > 60) prevSong();
    } else if (dragY > 120) {
      setFullOpen(false);
    }
    setDragY(0);
    touchStartRef.current = null;
    touchAxisRef.current = null;
  };

  if (!fullOpen || !currentSong) return null;

  const cover = getCoverUrl(currentSong);
  const hexAlpha = (hex: string, alpha: number) => {
    const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
    return `rgba(${r},${g},${b},${alpha})`;
  };

  return (
    <div className="immersive fixed inset-0 z-[80] bg-[#10111c] overflow-hidden flex flex-col animate-in fade-in-0 duration-300"
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      onTouchCancel={() => { touchStartRef.current = null; touchAxisRef.current = null; setDragY(0); }}
      onMouseMove={pokeControls}
      onFocus={pokeControls}
      style={{
        transform: dragY ? `translateY(${dragY}px)` : undefined,
        transition: dragY ? "none" : "transform 0.3s ease",
        "--accent": accent ?? undefined,
        "--accent-soft": accent ? hexAlpha(accent, 0.28) : undefined,
      } as React.CSSProperties}>
      {/* 背景：封面高斯模糊放大 + 主色浸染遮罩 */}
      {cover && (
        <img
          src={coverImage(currentSong, 600)} onError={fallbackCover}
          alt=""
          className="absolute inset-0 w-full h-full object-cover scale-125 blur-3xl"
        />
      )}
      <div className="absolute inset-0 bg-black/68" />
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_70%_45%,rgba(0,0,0,0.08),rgba(0,0,0,0.38))]" />
      {accent && <div className="absolute inset-0" style={{ background: "var(--accent-soft)" }} />}
      {/* 声浪流场：音频驱动的 WebGL 流场，随鼓点加速/提亮（性能模式下不渲染） */}
      <FlowCanvas accent={accent} className="absolute inset-0 w-full h-full pointer-events-none mix-blend-screen opacity-45" />

      {/* 顶部：收起 + 中段几何隔离拖拽区 + 队列（悬停时保持显示） */}
      <div
        className="relative z-10 flex items-center justify-between px-6 pt-5 transition-opacity duration-300"
        style={{ opacity: controlsVisible || isLoading || !isPlaying || queueOpen ? 1 : 0, paddingTop: "calc(1.25rem + var(--safe-top))" }}
        onMouseEnter={holdControls}
        onMouseLeave={pokeControls}
      >
        <button
          onClick={() => { setQueueOpen(false); setFullOpen(false); }}
          className="p-2 rounded-full text-white/80 hover:text-white hover:bg-white/10 cursor-pointer transition-colors shrink-0"
          title="收起"
        >
          <ChevronDown className="h-7 w-7" />
        </button>
        <div className="app-drag flex-1 self-stretch flex items-center justify-center min-w-8 mx-3">
          <div className="stage-status text-center pointer-events-none">
            <p className="text-[10px] uppercase tracking-[0.25em] text-white/65">{isLoading ? "正在切换" : isPlaying ? "正在播放" : "已暂停"}</p>
          </div>
        </div>
        <button aria-label="全屏播放队列" aria-expanded={queueOpen} title="查看队列"
          onClick={() => setQueueOpen(!queueOpen)}
          className="rounded-full p-2.5 text-white/90 hover:bg-white/10 cursor-pointer shrink-0">
          <ListMusic className="size-6" />
        </button>
      </div>

      <div className="relative z-10 flex-1 min-h-0 flex items-center justify-center px-4 sm:px-8">
        <div className={showLyricsView ? "stage stage-split" : "stage"}>
          <div className="stage-left">
            <div className="stage-cover" key={songKey(currentSong)}>
              <img src={coverImage(currentSong, 640)} onError={fallbackCover} alt={currentSong.name} />
              {!showLyricsView && <VisualizerBars barCount={14} maxHeight={30} className="mt-4" />}
            </div>
            {/* 宽屏双栏时，歌名、歌手与快捷操作紧贴封面下方，右栏留给完整通栏歌词 */}
            {showLyricsView && wide && (
              <div className="stage-meta mt-5 text-left">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <h2 className="text-xl lg:text-2xl font-bold text-white truncate drop-shadow-sm">{currentSong.name}</h2>
                    <div className="flex items-center gap-2 text-white/75 text-sm mt-1.5">
                      <SourcePicker full />
                      <span className="truncate">{currentSong.artists?.map((a) => a.name).join(" / ")}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0 pt-0.5">
                    <button
                      onClick={() => toggleFavorite(currentSong)}
                      className={cn(
                        "w-9 h-9 rounded-full flex items-center justify-center cursor-pointer transition-colors",
                        fav ? "text-red-400 bg-white/10" : "text-white/75 hover:text-white hover:bg-white/10"
                      )}
                      title={fav ? "取消收藏" : "收藏"}
                    >
                      <Heart className={cn("h-5 w-5", fav && "fill-red-400")} />
                    </button>
                    <button
                      onClick={() => setShowComments(true)}
                      className="w-9 h-9 rounded-full flex items-center justify-center cursor-pointer transition-colors text-white/75 hover:text-white hover:bg-white/10"
                      title="评论"
                    >
                      <MessageCircle className="h-5 w-5" />
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
          {showLyricsView && (
            <div className="stage-lines" ref={containerRef}>
              <SyncedLyrics key={songKey(currentSong)} />
            </div>
          )}
        </div>
      </div>

      {/* 歌名 + 歌手（单栏/无歌词时居中显示） */}
      {!(showLyricsView && wide) && (
        <div className="relative z-10 px-8 mt-4 pb-2 text-center">
          <h2 className="text-xl sm:text-2xl font-bold text-white truncate">{currentSong.name}</h2>
          <div className="flex items-center gap-2 justify-center text-white/75 text-sm mt-1">
            <SourcePicker full />
            <span className="truncate">{currentSong.artists?.map((a) => a.name).join(" / ")}</span>
          </div>
        </div>
      )}

      {/* 底部控制区（悬停时保持显示） */}
      <div
        className="transport relative z-10 px-3 sm:px-8 pt-2 max-w-xl mx-auto w-full transition-opacity duration-300"
        style={{ opacity: controlsVisible || isLoading || !isPlaying || queueOpen ? 1 : 0, pointerEvents: "auto", paddingBottom: "calc(2.5rem + var(--safe-bottom))" }}
        onMouseEnter={holdControls}
        onMouseLeave={pokeControls}
      >
        {/* 仅单栏布局需要切换视图。宽屏保留独立翻译开关。 */}
        {lyrics.length > 0 && (!wide || hasTrans) && (
          <div className="flex justify-center mb-3 gap-2 items-center">
            <button
              aria-pressed={!showLyricsView} onClick={() => setShowLyricsView(false)}
              className={cn("stage-tabs px-3 py-1 rounded-full text-xs cursor-pointer transition-colors", !showLyricsView ? "bg-white/25 text-white" : "text-white/50 hover:text-white/80")}
            >
              封面
            </button>
            <button
              aria-pressed={showLyricsView} onClick={() => setShowLyricsView(true)}
              className={cn("stage-tabs px-3 py-1 rounded-full text-xs cursor-pointer transition-colors", showLyricsView ? "bg-white/25 text-white" : "text-white/50 hover:text-white/80")}
            >
              歌词
            </button>
            {showLyricsView && hasTrans && (
              <button
                onClick={() => setLyricTrans(!lyricTrans)}
                className={cn(
                  "px-2.5 py-1 rounded-full text-xs cursor-pointer transition-colors border",
                  lyricTrans ? "bg-white/25 text-white border-white/25" : "text-white/50 border-white/15 hover:text-white/80"
                )}
                title={lyricTrans ? "隐藏翻译" : "显示翻译"}
              >
                译
              </button>
            )}
          </div>
        )}

        {/* 进度条（自订阅组件） */}
        <ProgressFill />

        {/* 控制按钮 */}
        <div className="transport-buttons flex items-center justify-center gap-8 mt-5 relative">
          {/* 切换模式后浮出模式名称，消除"图标没变像卡住"的困惑
              （列表循环/单曲循环共用循环图标，需文字辅助区分） */}
          {/* 常驻渲染 + opacity 过渡：淡入淡出；底色用专辑主色柔光（与页面同色系，不用高对比黑）；
              纯提示不拦截点击 */}
          <span
            className={cn(
              "absolute -top-9 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full backdrop-blur text-xs whitespace-nowrap border pointer-events-none transition-all duration-300",
              modeTip ? "opacity-100 -translate-y-1" : "opacity-0"
            )}
            style={{
              background: accent ? hexAlpha(accent, 0.4) : "rgba(255,255,255,0.12)",
              borderColor: accent ? hexAlpha(accent, 0.25) : "rgba(255,255,255,0.15)",
              color: "#fff",
            }}
          >
            {MODE_META[playMode].label}
          </span>
          <button
            onClick={cyclePlayMode}
            className={cn(
              "absolute left-0 size-10 grid place-items-center cursor-pointer transition-colors",
              playMode === "shuffle" ? "text-white" : "text-white/70 hover:text-white"
            )}
            title={MODE_META[playMode].label}
          >
            <ModeIcon className="h-5 w-5" />
          </button>
          <button onClick={() => prevSong()} className="text-white cursor-pointer transition-transform active:scale-90" title="上一首">
            <SkipBack className="h-8 w-8" fill="currentColor" />
          </button>
          <button
            onClick={togglePlay}
            className="w-16 h-16 rounded-full flex items-center justify-center cursor-pointer shadow-lg transition-transform active:scale-90"
            style={{ background: "#fff", color: "#111" }}
            title={isLoading ? "取消加载" : isPlaying ? "暂停" : "播放"}
          >
            {isLoading ? (
              <Loader2 className="h-7 w-7 animate-spin" />
            ) : isPlaying ? (
              <Pause className="h-7 w-7" fill="currentColor" />
            ) : (
              <Play className="h-7 w-7 ml-1" fill="currentColor" />
            )}
          </button>
          <button onClick={() => nextSong()} className="text-white cursor-pointer transition-transform active:scale-90" title="下一首">
            <SkipForward className="h-8 w-8" fill="currentColor" />
          </button>

          {/* 收藏 / 评论：单栏/无歌词时放在播控行右端（宽屏双栏已整合到封面下方） */}
          {!(showLyricsView && wide) && (
            <div className="absolute right-0 top-1/2 -translate-y-1/2 flex items-center gap-2">
              <button
                onClick={() => toggleFavorite(currentSong)}
                className={cn(
                  "w-10 h-10 rounded-full flex items-center justify-center cursor-pointer transition-colors",
                  fav ? "text-red-400" : "text-white/75 hover:text-white hover:bg-white/10"
                )}
                title={fav ? "取消收藏" : "收藏"}
              >
                <Heart className={cn("h-5 w-5", fav && "fill-red-400")} />
              </button>
              <button
                onClick={() => setShowComments(true)}
                className="w-10 h-10 rounded-full flex items-center justify-center cursor-pointer transition-colors text-white/75 hover:text-white hover:bg-white/10"
                title="评论"
              >
                <MessageCircle className="h-5 w-5" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* 评论弹窗（层级高于全屏页） */}
      {showComments && <CommentsDialog song={currentSong} open onOpenChange={setShowComments} />}
    </div>
  );
}
