import type { LyricLine } from "./types";

// 正常播放直接复用当前行。大跨度定位取最后一个不晚于播放时间的时间戳。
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
