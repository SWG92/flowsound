"use client";

import { useState, useEffect, useRef } from "react";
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
  Timer,
  Gauge,
  SlidersHorizontal,
  MessageCircle,
} from "lucide-react";
import { Slider } from "@/components/ui/slider";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { usePlayerStore } from "@/lib/store";
import { getSongUrl } from "@/lib/api";
import { AUDIO_QUALITY } from "@/lib/constants";
import type { AudioQuality } from "@/lib/constants";
import { useToast } from "@/components/ui/toast";
import { useAudioPlayer } from "@/hooks/use-player";
import { audioPlayer } from "@/lib/audio-player";
import type { PlayMode, MusicPlatform } from "@/lib/types";
import { cn, getCoverUrl, coverImage, fallbackCover } from "@/lib/utils";
import { LyricsDisplay } from "./lyrics";
import { EQPanel } from "./equalizer-panel";
import { CommentsDialog } from "./comments-dialog";
import { SourcePicker } from "./source-picker";
import { FullPlayer } from "./full-player";
import { ProgressBar } from "./progress";
import { PLAYER_DIALOG_SIZE } from "./dialog-sizes";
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

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const SLEEP_OPTIONS = [
  { label: "不关闭", value: 0 },
  { label: "播完当前歌", value: -1 },
  { label: "15分钟", value: 15 },
  { label: "30分钟", value: 30 },
  { label: "45分钟", value: 45 },
  { label: "60分钟", value: 60 },
];

// 播放栏按钮上的短标签（空间有限）
const QUALITY_SHORT_LABELS: Record<AudioQuality, string> = {
  smooth: "96K",
  standard: "128K",
  high: "320K",
  lossless: "无损",
};

const QUALITY_OPTIONS = (Object.entries(AUDIO_QUALITY) as [AudioQuality, { label: string; bitrate: string }][]).map(  ([value, val]) => ({
    value,
    label: val.label,
    short: val.bitrate === "999000" ? "无损" : `${parseInt(val.bitrate) / 1000}K`,
  })
);

/** 睡眠定时剩余时长角标文案：>1 分钟显示分钟（向上取整），最后一分钟显示秒 */
function formatSleepRemain(ms: number): string {
  if (ms <= 0) return "0s";
  const sec = Math.ceil(ms / 1000);
  return sec >= 60 ? `${Math.ceil(sec / 60)}m` : `${sec}s`;
}

export function PlayerBar() {
  // useAudioPlayer 负责把 URL/音量/倍速同步到播放器（副作用在 hook 内），
  // 进度显示与 seek 已拆分到 <ProgressBar />（自订阅，高频更新不再重渲染本组件）
  useAudioPlayer();
  const [showLyrics, setShowLyrics] = useState(false);
  const [showSpeed, setShowSpeed] = useState(false);
  const [showQuality, setShowQuality] = useState(false);
  const [timerMinutes, setSleepMinutes] = useState(0);
  const sleepAtEnd = usePlayerStore((s) => s.sleepAtEndOfTrack);
  const sleepMinutes = sleepAtEnd ? -1 : timerMinutes;
  // 睡眠定时剩余毫秒（角标实时倒计时；用绝对结束时间戳计算，后台节流也准确）
  const [sleepRemain, setSleepRemain] = useState(0);
  const sleepEndAtRef = useRef<number | null>(null);
  const [showSleep, setShowSleep] = useState(false);
  const [showEQ, setShowEQ] = useState(false);
  const [showComments, setShowComments] = useState(false);
  const [prevVolume, setPrevVolume] = useState(0.8);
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
  const sleepTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fadeIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const isFadingRef = useRef(false);
  const origVolumeRef = useRef<number>(0.8);
  const speedRef = useRef<HTMLDivElement>(null);
  const sleepRef = useRef<HTMLDivElement>(null);
  const qualityRef = useRef<HTMLDivElement>(null);
  const qualityRequest = useRef(0);

  // 启用系统媒体控制（锁屏/通知中心）
  useMediaSession();
  // 标签页标题显示当前歌曲
  useDocumentTitle();

  // 字段级订阅：收藏/主题/队列数据等无关切片变化不再引发播放栏重渲染
  const currentSong = usePlayerStore((s) => s.currentSong);
  const audioSource = usePlayerStore((s) => s.audioSource) ?? currentSong;
  // 专辑主色（共享取色缓存）：封面播放光环用它，与全屏页同一色彩体系
  const accent = useDominantColor(currentSong ? getCoverUrl(currentSong) : null);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const volume = usePlayerStore((s) => s.volume);
  const playMode = usePlayerStore((s) => s.playMode);
  const speed = usePlayerStore((s) => s.speed);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const setVolume = usePlayerStore((s) => s.setVolume);
  const setPlayMode = usePlayerStore((s) => s.setPlayMode);
  const setSpeed = usePlayerStore((s) => s.setSpeed);
  const nextSong = usePlayerStore((s) => s.nextSong);
  const prevSong = usePlayerStore((s) => s.prevSong);
  const toggleFavorite = usePlayerStore((s) => s.toggleFavorite);
  const setShowQueue = usePlayerStore((s) => s.setShowQueue);
  const showQueue = usePlayerStore((s) => s.showQueue);
  const isLoading = usePlayerStore((s) => s.isLoading);
  const audioQuality = usePlayerStore((s) => s.audioQuality);
  const trialClip = usePlayerStore((s) => s.trialClip);
  const setAudioQuality = usePlayerStore((s) => s.setAudioQuality);
  const setShowFullPlayer = usePlayerStore((s) => s.setShowFullPlayer);
  // 收藏用派生布尔：只在"当前歌曲是否已收藏"翻转时重渲染
  const isCurrentFavorite = usePlayerStore((s) => (s.currentSong ? s.favorites.includes(s.currentSong.id) : false));

  const { showToast } = useToast();

  const ModeIcon = MODE_ICONS[playMode];

  const cyclePlayMode = () => {
    const modes: PlayMode[] = ["list", "single", "shuffle"];
    const idx = modes.indexOf(playMode);
    setPlayMode(modes[(idx + 1) % modes.length]);
  };

  // 倍速控制 - 直接更新 store，useAudioPlayer 会自动同步到播放器
  const handleSpeedChange = (newSpeed: number) => {
    setSpeed(newSpeed);
    setShowSpeed(false);
  };

  // 切歌或再次切音质后，旧请求不再覆盖新曲和偏好。
  const handleQualityChange = async (quality: AudioQuality) => {
    const request = ++qualityRequest.current;
    setShowQuality(false);
    const label = AUDIO_QUALITY[quality].label;

    const song = usePlayerStore.getState().currentSong;
    if (!song || !audioPlayer.hasSource()) {
      setAudioQuality(quality);
      showToast(`已切换至${label}`);
      return;
    }
    const active = () => request === qualityRequest.current && usePlayerStore.getState().currentSong === song;
    try {
      const source = usePlayerStore.getState().audioSource ?? song;
      const url = await getSongUrl(
        source.id,
        quality,
        (source.platform || "netease") as MusicPlatform,
        source.platformId
      );
      if (!active()) return;
      if (url) {
        setAudioQuality(quality);
        audioPlayer.reloadAtPosition(url);
        showToast(`已切换至${label}`);
      } else {
        showToast(`${label}暂不可用，已保留原音质`, "warning");
      }
    } catch {
      if (active()) showToast("切换音质失败，请稍后重试", "error");
    }
  };

  // 定时关闭（带渐弱效果）
  // 注意：渐弱用 setInterval 而不是 requestAnimationFrame —— 后台标签页会暂停 rAF，
  // 导致定时关闭在挂后台时永远不触发（边听边切走恰恰是最主要的场景）
  const handleSleep = (minutes: number) => {
    // 清理之前的定时器和渐弱动画
    if (sleepTimerRef.current) clearTimeout(sleepTimerRef.current);
    if (fadeIntervalRef.current) clearInterval(fadeIntervalRef.current);
    // 只有渐弱已开始修改过音量时才需要恢复
    if (isFadingRef.current) {
      setVolume(origVolumeRef.current);
      isFadingRef.current = false;
    }
    // 分钟式定时与"播完当前歌"互斥：设其一即清另一
    usePlayerStore.getState().setSleepAtEndOfTrack(minutes === -1);

    setSleepMinutes(Math.max(0, minutes));
    setShowSleep(false);

    if (minutes <= 0) {
      // 取消定时：清掉剩余时间显示
      sleepEndAtRef.current = null;
      setSleepRemain(0);
      return;
    }

    const totalMs = minutes * 60 * 1000;
    const fadeDuration = Math.min(30000, totalMs * 0.15); // 渐弱时间：30秒 或 总时长的15%
    const fadeStartDelay = totalMs - fadeDuration;

    // 倒计时显示：记录绝对结束时间（setInterval 在后台会被节流，用时间戳算剩余才准）。
    // eslint-disable-next-line react-hooks/purity -- 此处是点击事件处理器（非渲染期），取当前时间是必要行为
    if (minutes > 0) sleepEndAtRef.current = Date.now() + totalMs;
    setSleepRemain(totalMs);

    // 阶段1：等待到渐弱开始时间
    sleepTimerRef.current = setTimeout(() => {
      // 记录原始音量，渐弱从这里开始
      origVolumeRef.current = usePlayerStore.getState().volume;
      isFadingRef.current = true;
      const startVol = origVolumeRef.current;
      const fadeStart = (sleepEndAtRef.current ?? Date.now()) - fadeDuration;

      // 阶段2：渐弱（从当前音量到 0），setInterval 在后台标签页仍会触发
      fadeIntervalRef.current = setInterval(() => {
        const progress = Math.min((Date.now() - fadeStart) / fadeDuration, 1);
        setVolume(startVol * (1 - progress));

        if (progress >= 1) {
          if (fadeIntervalRef.current) clearInterval(fadeIntervalRef.current);
          fadeIntervalRef.current = null;
          isFadingRef.current = false;
          // 渐弱完成 → 暂停播放并恢复原始音量
          usePlayerStore.getState().setPlaying(false);
          setSleepMinutes(0);
          sleepEndAtRef.current = null;
          setSleepRemain(0);
          setVolume(origVolumeRef.current);
        }
      }, 250);
    }, fadeStartDelay);
  };

  // 睡眠定时倒计时：每秒按绝对结束时间戳刷新剩余量（后台节流不影响准确性）
  useEffect(() => {
    if (sleepMinutes <= 0) return;
    const tick = () => {
      const endAt = sleepEndAtRef.current;
      setSleepRemain(endAt ? Math.max(0, endAt - Date.now()) : 0);
    };
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [sleepMinutes]);

  // 静音切换
  const toggleMute = () => {
    if (volume > 0) {
      setPrevVolume(volume);
      setVolume(0);
    } else {
      setVolume(prevVolume);
    }
  };

  // 点击外部关闭下拉菜单
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (speedRef.current && !speedRef.current.contains(e.target as Node)) {
        setShowSpeed(false);
      }
      if (sleepRef.current && !sleepRef.current.contains(e.target as Node)) {
        setShowSleep(false);
      }
      if (qualityRef.current && !qualityRef.current.contains(e.target as Node)) {
        setShowQuality(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  useEffect(() => {
    return () => {
      if (sleepTimerRef.current) clearTimeout(sleepTimerRef.current);
      if (fadeIntervalRef.current) clearInterval(fadeIntervalRef.current);
    };
  }, []);

  // 网页端待机态：没有播放过歌曲时也常驻栏（否则底部 92px 预留区是一段空白）；
  // 桌面端启动即恢复快照所以总有歌，走不到这里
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
          {/* 音质选择 - 下拉菜单 */}
          <div className="relative hidden min-[425px]:block" ref={qualityRef}>
            <Button
              variant="ghost"
              size="sm"
              className={cn(
                "cursor-pointer h-8 px-1.5 md:px-2 text-[11px] md:text-xs font-medium tabular-nums",
                audioQuality !== "high" && "text-primary"
              )}
              disabled={!!audioSource?.platform && audioSource.platform !== "netease"}
              onClick={() => { setShowQuality(!showQuality); setShowSpeed(false); setShowSleep(false); }}
              title={audioSource?.platform && audioSource.platform !== "netease" ? "此音源由平台自动选择音质" : `音质：${AUDIO_QUALITY[audioQuality].label}${currentSong ? "（切换后当前歌曲按新音质重新加载）" : ""}`}
            >
              {trialClip ? "试听" : audioSource?.platform && audioSource.platform !== "netease" ? "自动" : QUALITY_SHORT_LABELS[audioQuality]}
            </Button>
            {showQuality && (
              <div className="absolute bottom-full right-0 mb-2 glass rounded-lg p-1 min-w-[132px] shadow-lg z-[60]">
                {/* 只显示当前歌曲实际可用的音质档（qualities 来自上游各档资源字段）；
                    无损档一律不显示：实测匿名账号（含免费歌）请求无损一律降级 320K，
                    无损是网易云黑胶特权；QQ/酷狗来源无 qualities 数据时按此规则过滤 */}
                {QUALITY_OPTIONS.filter(
                  (opt) =>
                    opt.value !== "lossless" &&
                    (!audioSource?.qualities || audioSource.qualities.includes(opt.value))
                ).map((opt) => (
                  <button
                    key={opt.value}
                    className={cn(
                      "w-full py-1.5 px-3 rounded text-sm transition-colors cursor-pointer text-left flex items-center justify-between gap-2",
                      audioQuality === opt.value ? "bg-primary text-primary-foreground" : "hover:bg-muted/50"
                    )}
                    onClick={() => handleQualityChange(opt.value)}
                  >
                    <span>{opt.label}</span>
                    <span className="text-[10px] opacity-70">{opt.short}</span>
                  </button>
                ))}
                {/* 低音质资源歌曲（如综艺现场版/抖音版）说明，避免"为什么只有两项"的困惑 */}
                {audioSource?.qualities && !audioSource.qualities.includes("high") && (
                  <p className="px-3 pt-1.5 pb-0.5 text-[10px] text-muted-foreground border-t border-border/40 mt-1">
                    本曲上游仅提供低音质资源
                  </p>
                )}
              </div>
            )}
          </div>

          {/* 倍速 - 下拉菜单 */}
          <div className="relative hidden md:block" ref={speedRef}>
            <Button
              variant="ghost"
              size="icon"
              className={cn("cursor-pointer h-8 w-8 relative", speed !== 1 && "text-primary")}
              onClick={() => { setShowSpeed(!showSpeed); setShowSleep(false); }}
              title="倍速播放"
            >
              <Gauge className="h-4 w-4" />
              {speed !== 1 && (
                <span className="absolute -top-1 -right-1 text-[8px] bg-primary text-primary-foreground rounded px-0.5">
                  {speed}x
                </span>
              )}
            </Button>
            {showSpeed && (
              <div className="absolute bottom-full right-0 mb-2 glass rounded-lg p-1 min-w-[80px] shadow-lg z-[60]">
                {SPEEDS.map((s) => (
                  <button
                    key={s}
                    className={cn(
                      "w-full py-1.5 px-3 rounded text-sm transition-colors cursor-pointer text-center",
                      speed === s ? "bg-primary text-primary-foreground" : "hover:bg-muted/50"
                    )}
                    onClick={() => handleSpeedChange(s)}
                  >
                    {s}x
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* 均衡器 */}
          <Button
            variant="ghost"
            size="icon"
            className="cursor-pointer h-8 w-8 hidden md:flex"
            onClick={() => setShowEQ(true)}
            title="均衡器"
          >
            <SlidersHorizontal className="h-4 w-4" />
          </Button>

          {/* 定时关闭 - 下拉菜单（移动端也可用：睡前定时是手机高频场景） */}
          <div className="relative" ref={sleepRef}>
            <Button
              variant="ghost"
              size="icon"
              className={cn("cursor-pointer h-8 w-8 relative", sleepMinutes !== 0 && "text-primary")}
              onClick={() => { setShowSleep(!showSleep); setShowSpeed(false); }}
              title={
                sleepMinutes === -1
                  ? "定时关闭：播完当前歌后停止"
                  : sleepMinutes > 0
                    ? `定时关闭：还剩 ${formatSleepRemain(sleepRemain)}`
                    : "定时关闭"
              }
            >
              <Timer className="h-4 w-4" />
              {sleepMinutes !== 0 && (
                <span className="absolute -top-1 -right-1 text-[8px] bg-primary text-primary-foreground rounded px-0.5">
                  {sleepMinutes === -1 ? "完" : formatSleepRemain(sleepRemain)}
                </span>
              )}
            </Button>
            {showSleep && (
              <div className="absolute bottom-full right-0 mb-2 glass rounded-lg p-1 min-w-[100px] shadow-lg z-[60]">
                {SLEEP_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    className={cn(
                      "w-full py-1.5 px-3 rounded text-sm transition-colors cursor-pointer text-left",
                      sleepMinutes === opt.value ? "bg-primary text-primary-foreground" : "hover:bg-muted/50"
                    )}
                    onClick={() => handleSleep(opt.value)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* 播放队列 */}
          <Button variant="ghost" size="icon" className="cursor-pointer h-8 w-8" onClick={() => setShowQueue(!showQueue)} title="播放队列">
            <ListMusic className="h-4 w-4" />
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
      <FullPlayer />

      {/* 歌词弹窗 */}
      <Dialog open={showLyrics} onOpenChange={setShowLyrics}>
        <DialogContent className={cn("glass flex flex-col p-0 overflow-hidden", PLAYER_DIALOG_SIZE)}>
          <DialogHeader className="px-6 pt-6 pb-2">
            <DialogTitle className="text-center">{currentSong?.name || "歌词"}</DialogTitle>
            <p className="text-xs text-muted-foreground text-center">{currentSong?.artists?.map((a) => a.name).join(" / ")}</p>
            <div className="flex justify-center mt-2">
              <Button
                variant="outline"
                size="xs"
                // 不关闭歌词窗：评论窗叠在它上面，关闭评论后自然回到歌词（弹窗栈行为）
                onClick={() => setShowComments(true)}
                className="cursor-pointer text-xs"
              >
                <MessageCircle className="h-3 w-3 mr-1" />查看评论
              </Button>
            </div>
          </DialogHeader>
          <div className="flex-1 overflow-hidden">
            <LyricsDisplay />
          </div>
        </DialogContent>
      </Dialog>

      {/* 均衡器面板 */}
      <EQPanel open={showEQ} onClose={() => setShowEQ(false)} />

      {/* 评论弹窗 */}
      <CommentsDialog song={currentSong} open={showComments} onOpenChange={setShowComments} />
    </>
  );
}
