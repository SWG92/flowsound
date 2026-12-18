"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Gauge, SlidersHorizontal, Timer, Volume2, VolumeX, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Slider } from "@/components/ui/slider";
import { useToast } from "@/components/ui/toast";
import { useSleepTimer } from "@/hooks/use-sleep-timer";
import { getSongUrl } from "@/lib/api";
import { audioPlayer } from "@/lib/audio-player";
import { AUDIO_QUALITY, type AudioQuality } from "@/lib/constants";
import { usePlayerStore } from "@/lib/store";
import type { MusicPlatform } from "@/lib/types";
import { cn } from "@/lib/utils";

const EQPanel = dynamic(() => import("./equalizer-panel").then((m) => m.EQPanel), { ssr: false });
type Menu = "quality" | "speed" | "sleep" | "mobile" | "eq";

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

export function PlaybackTools() {
  const [menu, setMenu] = useState<Menu | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const qualityRequest = useRef(0);
  const { showToast } = useToast();
  const { minutes: sleepMinutes, remaining: sleepRemain, choose } = useSleepTimer();
  const volume = usePlayerStore((s) => s.volume);
  const setVolume = usePlayerStore((s) => s.setVolume);
  const toggleMute = usePlayerStore((s) => s.toggleMute);
  const currentSong = usePlayerStore((s) => s.currentSong);
  const audioSource = usePlayerStore((s) => s.audioSource) ?? currentSong;
  const isLoading = usePlayerStore((s) => s.isLoading);
  const speed = usePlayerStore((s) => s.speed);
  const setSpeed = usePlayerStore((s) => s.setSpeed);
  const audioQuality = usePlayerStore((s) => s.audioQuality);
  const trialClip = usePlayerStore((s) => s.trialClip);
  const setAudioQuality = usePlayerStore((s) => s.setAudioQuality);
  const automatic = !!audioSource?.platform && audioSource.platform !== "netease";
  const qualities = QUALITY_OPTIONS.filter(({ value }) => value !== "lossless" &&
    (!audioSource?.qualities?.length || audioSource.qualities.includes(value)));

  const toggle = (key: Menu) => {
    usePlayerStore.getState().setShowQueue(false);
    setMenu(menu === key ? null : key);
  };
  const openEQ = () => toggle("eq");
  const handleSleep = (minutes: number) => {
    choose(minutes);
    setMenu(null);
  };
  useEffect(() => {
    if (!menu || menu === "mobile" || menu === "eq") return;
    const outside = (e: PointerEvent) => {
      if (!panel.current?.contains(e.target as Node)) setMenu(null);
    };
    const dismiss = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenu(null);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", dismiss);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", dismiss);
    };
  }, [menu]);

  // 倍速控制 - 直接更新 store，useAudioPlayer 会自动同步到播放器
  const handleSpeedChange = (newSpeed: number) => {
    setSpeed(newSpeed);
    setMenu(null);
  };

  // 切歌或再次切音质后，旧请求不再覆盖新曲和偏好。
  const handleQualityChange = async (quality: AudioQuality) => {
    const request = ++qualityRequest.current;
    setMenu(null);
    const label = AUDIO_QUALITY[quality].label;

    const song = usePlayerStore.getState().currentSong;
    if (!song || !audioPlayer.hasSource()) {
      setAudioQuality(quality);
      showToast(`已切换至${label}`);
      return;
    }
    const active = () => request === qualityRequest.current && usePlayerStore.getState().currentSong === song && !usePlayerStore.getState().isLoading;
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

  const chip = (active: boolean) => cn("rounded-xl text-xs py-2.5 cursor-pointer transition-colors",
    active ? "bg-primary text-primary-foreground" : "bg-foreground/5 hover:bg-foreground/10");
  return (
    <div ref={panel} className="flex items-center gap-1 md:gap-2">
      {/* 音质选择 - 下拉菜单 */}
      <div className="relative hidden md:block">
        <Button
          variant="ghost"
          size="sm"
          className={cn(
            "cursor-pointer h-8 px-1.5 md:px-2 text-[11px] md:text-xs font-medium tabular-nums",
            audioQuality !== "high" && "text-primary"
          )}
          disabled={automatic || isLoading}
          aria-expanded={menu === "quality"}
          onClick={() => toggle("quality")}
          title={automatic ? "此音源由平台自动选择音质" : `音质：${AUDIO_QUALITY[audioQuality].label}${currentSong ? "（切换后当前歌曲按新音质重新加载）" : ""}`}
        >
          {trialClip ? "试听" : automatic ? "自动" : QUALITY_SHORT_LABELS[audioQuality]}
        </Button>
        {menu === "quality" && (
          <div className="absolute bottom-full right-0 mb-2 playback-menu glass rounded-xl p-1.5 min-w-[132px] shadow-lg z-[60]">

            {qualities.map((opt) => (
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
            {!!audioSource?.qualities?.length && !audioSource.qualities.includes("high") && (
              <p className="px-3 pt-1.5 pb-0.5 text-[10px] text-muted-foreground border-t border-border/40 mt-1">
                本曲上游仅提供低音质资源
              </p>
            )}
          </div>
        )}
      </div>

      {/* 倍速 - 下拉菜单 */}
      <div className="relative hidden md:block">
        <Button
          variant="ghost"
          size="icon"
          className={cn("cursor-pointer h-8 w-8 relative", speed !== 1 && "text-primary")}
          aria-expanded={menu === "speed"}
          onClick={() => toggle("speed")}
          title="倍速播放"
        >
          <Gauge className="h-4 w-4" />
          {speed !== 1 && (
            <span className="absolute -top-1 -right-1 text-[10px] bg-primary text-primary-foreground rounded px-0.5">
              {speed}x
            </span>
          )}
        </Button>
        {menu === "speed" && (
          <div className="absolute bottom-full right-0 mb-2 playback-menu glass rounded-xl p-1.5 min-w-[80px] shadow-lg z-[60]">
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
        onClick={openEQ}
        title="均衡器"
      >
        <SlidersHorizontal className="h-4 w-4" />
      </Button>

      {/* 定时关闭 - 下拉菜单（移动端也可用：睡前定时是手机高频场景） */}
      <div className="relative hidden md:block">
        <Button
          variant="ghost"
          size="icon"
          className={cn("cursor-pointer h-8 w-8 relative", sleepMinutes !== 0 && "text-primary")}
          aria-expanded={menu === "sleep"}
          onClick={() => toggle("sleep")}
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
            <span className="absolute -top-1 -right-1 text-[10px] bg-primary text-primary-foreground rounded px-0.5">
              {sleepMinutes === -1 ? "完" : formatSleepRemain(sleepRemain)}
            </span>
          )}
        </Button>
        {menu === "sleep" && (
          <div className="absolute bottom-full right-0 mb-2 playback-menu glass rounded-xl p-1.5 min-w-[100px] shadow-lg z-[60]">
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
      <Button size="icon" variant="ghost" className="relative md:hidden size-8" aria-label="播放设置"
        onClick={() => toggle("mobile")}>
        <SlidersHorizontal className="size-4" />
        {sleepMinutes !== 0 && <span className="absolute top-0 right-0 bg-primary rounded-full size-2" />}
      </Button>
      <Dialog open={menu === "mobile"} onOpenChange={(v) => { if (!v && menu === "mobile") setMenu(null); }}>
        <DialogContent className="glass p-5 gap-5">
          <DialogHeader><DialogTitle className="flex items-center gap-2"><SlidersHorizontal className="size-4 text-primary" />播放设置</DialogTitle></DialogHeader>
          <div className="flex items-center gap-3 rounded-2xl bg-primary/5 pl-1 pr-3 py-1.5">
            <Button variant="ghost" size="icon" onClick={toggleMute} aria-label={volume ? "静音" : "取消静音"}>
              {volume ? <Volume2 /> : <VolumeX />}
            </Button>
            <Slider aria-label="播放音量" className="flex-1" max={1} step={0.01} value={[volume]}
              onValueChange={(v) => setVolume(Array.isArray(v) ? v[0] : v)} />
            <span className="text-xs w-9 text-right tabular-nums">{Math.round(volume * 100)}%</span>
          </div>
          <div>
            <h3 className="font-medium mb-2">倍速播放</h3>
            <div className="grid grid-cols-3 gap-2">
              {SPEEDS.map((s) => (
                <button key={s} aria-pressed={speed === s} className={chip(speed === s)} onClick={() => setSpeed(s)}>{s}x</button>
              ))}
            </div>
          </div>
          <div>
            <h3 className="font-medium mb-2">音质</h3>
            {automatic ? <p className="text-xs text-muted-foreground">当前平台自动选择音质</p> : (
              <div className="grid grid-cols-3 gap-2">
                {qualities.map((q) => (
                  <button key={q.value} disabled={isLoading} aria-pressed={q.value === audioQuality} className={chip(q.value === audioQuality)}
                    onClick={() => handleQualityChange(q.value)}>{q.short}</button>
                ))}
              </div>
            )}
          </div>
          <div>
            <h3 className="font-medium mb-2 flex justify-between">定时关闭
              {sleepMinutes > 0 && <span className="text-xs text-primary">剩余 {formatSleepRemain(sleepRemain)}</span>}
            </h3>
            <div className="grid grid-cols-3 gap-2">
              {SLEEP_OPTIONS.map((opt) => (
                <button key={opt.value} aria-pressed={sleepMinutes === opt.value} className={chip(sleepMinutes === opt.value)}
                  onClick={() => choose(opt.value)}>{opt.label}</button>
              ))}
            </div>
          </div>
          <Button variant="outline" onClick={openEQ}><SlidersHorizontal />均衡器<ChevronRight className="ml-auto" /></Button>
        </DialogContent>
      </Dialog>
      {menu === "eq" && <EQPanel open onClose={() => setMenu(null)} />}
    </div>
  );
}
