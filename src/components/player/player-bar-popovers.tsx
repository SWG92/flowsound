import { Volume2, VolumeX } from "lucide-react";
import { AUDIO_QUALITY, type AudioQuality } from "@/lib/constants";
import { PLATFORMS } from "@/lib/platforms/types";
import type { MusicPlatform } from "@/lib/types";

const SPEEDS = [0.75, 1, 1.25, 1.5, 2];
const SLEEPS = [
  { label: "关闭定时", value: 0 },
  { label: "播完当前曲", value: -1 },
  { label: "15 分钟", value: 15 },
  { label: "30 分钟", value: 30 },
  { label: "60 分钟", value: 60 },
];

function fmtTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function SourceSwitchPopover({
  choices,
  activePlat,
  onSelect,
}: {
  choices: MusicPlatform[];
  activePlat: MusicPlatform;
  onSelect: (p: MusicPlatform) => void;
}) {
  return (
    <div className="absolute bottom-full left-0 mb-2.5 w-38 rounded-2xl border border-[var(--border-strong)] bg-[var(--modal-bg)] backdrop-blur-2xl shadow-[var(--shadow-elevated)] p-1.5 z-50">
      <p className="px-2.5 py-1 text-[10px] text-[var(--text-muted)]">切换播放音源</p>
      {choices.map((p) => (
        <button
          key={p}
          type="button"
          onClick={() => onSelect(p)}
          className={`w-full text-left px-2.5 py-1.5 rounded-xl text-xs cursor-pointer transition-colors ${
            activePlat === p
              ? "bg-[var(--accent-soft)] text-[var(--accent)] font-medium"
              : "hover:bg-[var(--bg-hover)]"
          }`}
        >
          {PLATFORMS[p].name}
        </button>
      ))}
    </div>
  );
}

export function QualitySwitchPopover({
  quality,
  onSelect,
}: {
  quality: AudioQuality;
  onSelect: (q: AudioQuality) => void;
}) {
  const entries = Object.entries(AUDIO_QUALITY) as [
    AudioQuality,
    (typeof AUDIO_QUALITY)[AudioQuality],
  ][];
  return (
    <div className="absolute bottom-full right-0 mb-2.5 w-38 rounded-2xl border border-[var(--border-strong)] bg-[var(--modal-bg)] backdrop-blur-2xl shadow-[var(--shadow-elevated)] p-1.5 z-50">
      {entries.map(([k, v]) => (
        <button
          key={k}
          type="button"
          onClick={() => onSelect(k)}
          className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-xl text-xs cursor-pointer transition-colors ${
            quality === k
              ? "bg-[var(--accent-soft)] text-[var(--accent)] font-medium"
              : "hover:bg-[var(--bg-hover)]"
          }`}
        >
          <span>{v.label}</span>
          <span className="text-[10px] opacity-70 tabular-nums">{v.short}</span>
        </button>
      ))}
    </div>
  );
}

export function SpeedAndSleepPopover({
  speed,
  onSelectSpeed,
  sleepMinutes,
  sleepRemaining,
  onSelectSleep,
}: {
  speed: number;
  onSelectSpeed: (s: number) => void;
  sleepMinutes: number;
  sleepRemaining: number;
  onSelectSleep: (val: number) => void;
}) {
  return (
    <div className="absolute bottom-full right-0 mb-2.5 w-60 rounded-2xl border border-[var(--border-strong)] bg-[var(--modal-bg)] backdrop-blur-2xl shadow-[var(--shadow-elevated)] p-1.5 z-50">
      <div className="p-2 space-y-3">
        <div>
          <p className="text-[11px] text-[var(--text-muted)] mb-1.5">播放倍速</p>
          <div className="grid grid-cols-5 gap-1">
            {SPEEDS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => onSelectSpeed(s)}
                className={`py-1 rounded-lg text-[11px] cursor-pointer transition-colors ${
                  speed === s
                    ? "bg-[var(--accent)] text-[var(--accent-fg)] font-medium"
                    : "bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)]"
                }`}
              >
                {s}x
              </button>
            ))}
          </div>
        </div>
        <div>
          <div className="flex items-center justify-between text-[11px] mb-1.5">
            <span className="text-[var(--text-muted)]">睡眠定时</span>
            {sleepMinutes !== 0 && (
              <span className="text-[var(--accent)] font-medium tabular-nums">
                {sleepMinutes === -1
                  ? "播完当前曲后停止"
                  : `剩余 ${fmtTime(Math.ceil(sleepRemaining / 1000))}`}
              </span>
            )}
          </div>
          <div className="space-y-0.5">
            {SLEEPS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => onSelectSleep(opt.value)}
                className={`w-full text-left px-2.5 py-1.5 rounded-xl text-xs cursor-pointer transition-colors ${
                  sleepMinutes === opt.value
                    ? "bg-[var(--accent-soft)] text-[var(--accent)] font-medium"
                    : "hover:bg-[var(--bg-hover)]"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function NarrowVolumePopover({
  volume,
  onToggleMute,
  onChangeVolume,
}: {
  volume: number;
  onToggleMute: () => void;
  onChangeVolume: (v: number) => void;
}) {
  return (
    <div className="absolute bottom-full right-0 mb-2.5 w-48 rounded-2xl border border-[var(--border-strong)] bg-[var(--modal-bg)] backdrop-blur-2xl shadow-[var(--shadow-elevated)] p-1.5 z-50">
      <div className="px-2 py-1.5 flex items-center gap-2">
        <button
          type="button"
          title={volume > 0 ? "静音" : "恢复音量"}
          aria-label={volume > 0 ? "静音" : "恢复音量"}
          onClick={onToggleMute}
          className="size-7 rounded-lg grid place-items-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer shrink-0 transition-colors"
        >
          {volume > 0 ? <Volume2 className="size-3.5" /> : <VolumeX className="size-3.5" />}
        </button>
        <div className="fs-range-wrap flex-1 flex items-center">
          <input
            type="range"
            aria-label="音量"
            min={0}
            max={1}
            step={0.01}
            value={volume}
            onChange={(e) => onChangeVolume(Number(e.target.value))}
            style={{
              background: `linear-gradient(to right, var(--text-primary) ${volume * 100}%, var(--border-strong) ${volume * 100}%)`,
            }}
            className="fs-range w-full h-1 rounded-full"
          />
        </div>
      </div>
    </div>
  );
}
