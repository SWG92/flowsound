export const CROSSFADE_MIN_SEC = 0;
export const CROSSFADE_MAX_SEC = 8;

/**
 * 将曲间交叉淡入淡出秒数钳制在 0..8 的整数秒区间。
 */
export function clampCrossfadeSec(sec: unknown): number {
  if (typeof sec === "boolean" || sec === null || sec === undefined || sec === "") {
    return 0;
  }
  const num = Number(sec);
  if (!Number.isFinite(num)) return 0;
  const clamped = Math.max(CROSSFADE_MIN_SEC, Math.min(CROSSFADE_MAX_SEC, Math.round(num)));
  return Object.is(clamped, -0) ? 0 : clamped;
}

/**
 * 计算当前曲目实际生效的交叉淡入淡出秒数：
 * - 关闭（<= 0）或时长未知时返回 0；
 * - 短音频/音效片段保护（总时长 < max(12s, crossfadeSec * 2.5)）自动退回 0 秒无缝切歌，避免首尾都被吃掉。
 */
export function effectiveCrossfadeSec(crossfadeSec: number, durationSec: number): number {
  const clean = clampCrossfadeSec(crossfadeSec);
  if (clean <= 0 || !Number.isFinite(durationSec) || durationSec < Math.max(12, clean * 2.5)) {
    return 0;
  }
  return clean;
}

/**
 * 等功率交叉混音增益曲线（Constant-Power Crossfade）：
 * `fadeOut = cos(p * π / 2)`，`fadeIn = sin(p * π / 2)`，
 * 满足 `fadeOut² + fadeIn² = 1`，消除线性交叉中段 -3dB 声压塌陷。
 */
export function equalPowerGain(progress: number): { fadeOut: number; fadeIn: number } {
  const p = Number.isNaN(progress) ? 0 : Math.max(0, Math.min(1, progress));
  if (p <= 0) return { fadeOut: 1, fadeIn: 0 };
  if (p >= 1) return { fadeOut: 0, fadeIn: 1 };
  const angle = p * Math.PI * 0.5;
  return {
    fadeOut: Math.cos(angle),
    fadeIn: Math.sin(angle),
  };
}

/**
 * 半余弦 S 型平滑渐变曲线（两端一阶导数为 0，用于 180ms 暂停渐隐、220ms 恢复渐显与手动切歌微淡变）。
 */
export function softRampGain(progress: number): number {
  const p = Number.isNaN(progress) ? 0 : Math.max(0, Math.min(1, progress));
  if (p <= 0) return 0;
  if (p >= 1) return 1;
  return 0.5 - 0.5 * Math.cos(p * Math.PI);
}

/**
 * 独立桌面悬浮歌词窗本地 60fps 时钟锚点插值：
 * 仅在行切换、播放/暂停、倍速/偏移变化或跳播时接收一次主窗口锚点，
 * 本地按 `(nowMs - sentAtMs) * speed` 零 IPC 丝滑推进逐字时间；暂停态严格冻结在锚点时间。
 */
export function interpolateAnchorLyricTime(
  lyricTime: number | undefined,
  sentAtMs: number | undefined,
  nowMs: number,
  playing: boolean,
  speed: number | undefined
): number {
  const base = typeof lyricTime === "number" && Number.isFinite(lyricTime) ? lyricTime : 0;
  if (
    !playing ||
    typeof sentAtMs !== "number" ||
    !Number.isFinite(sentAtMs) ||
    !Number.isFinite(nowMs)
  ) {
    return base;
  }
  const elapsedSec = Math.max(0, (nowMs - sentAtMs) / 1000);
  const rate = typeof speed === "number" && Number.isFinite(speed) && speed > 0 ? speed : 1;
  return base + elapsedSec * rate;
}
