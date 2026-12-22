import type { LyricLine } from "./types";

/** 视觉提前量（秒）：补偿渲染管线与人耳感知延迟，所有渲染点统一复用 */
export const LYRIC_LEAD_SEC = 0.08;
export const LYRIC_OFFSET_MIN = -15;
export const LYRIC_OFFSET_MAX = 15;

export type LyricOffsetMap = Record<string, number>;

/** 规范化单曲歌词偏移（秒），精确到 0.05s 并钳制在 [-15, 15] */
export function clampLyricOffset(sec: number): number {
  if (!Number.isFinite(sec)) return 0;
  const clamped = Math.max(LYRIC_OFFSET_MIN, Math.min(LYRIC_OFFSET_MAX, sec));
  const rounded = Math.round(clamped * 20) / 20;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * 计算统一有效歌词时间（秒）：
 * - 正的 offsetSec 表示歌词提前出现（追赶偏慢的歌词）；
 * - 负的 offsetSec 表示歌词延后出现（等待偏快的歌词或带前奏的 MV 音源）。
 */
export function effectiveLyricTime(audioTime: number, speed = 1, offsetSec = 0): number {
  const rate = Number.isFinite(speed) && speed > 0 ? speed : 1;
  const off = Number.isFinite(offsetSec) ? offsetSec : 0;
  return audioTime + LYRIC_LEAD_SEC * rate + off;
}

/** 点击某句歌词跳转时的目标音频时间（抵消当前单曲偏移量，使落点精准对齐人声） */
export function lyricSeekTarget(lineTime: number, offsetSec = 0): number {
  const off = Number.isFinite(offsetSec) ? offsetSec : 0;
  return Math.max(0, lineTime - off);
}

export function formatLyricOffset(offsetSec: number): string {
  const clean = clampLyricOffset(offsetSec);
  if (Math.abs(clean) < 0.01) return "0.0s";
  const sign = clean > 0 ? "+" : "";
  const digits = Math.abs(clean * 10 - Math.round(clean * 10)) > 0.01 ? 2 : 1;
  return `${sign}${clean.toFixed(digits)}s`;
}

// 正常播放直接复用当前行；大跨度定位二分查找最后一个不晚于播放时间的时间戳。
export function lyricIndex(lines: LyricLine[], time: number, current = -1) {
  if (!lines.length || time < lines[0].time) return -1;
  if (lines[current]?.time <= time && (!lines[current + 1] || lines[current + 1].time > time)) return current;
  let lo = 0, hi = lines.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (lines[mid].time <= time) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}
