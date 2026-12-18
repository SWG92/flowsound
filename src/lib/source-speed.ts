import type { MusicPlatform } from "./types";

// 只统计真实取址，不发额外探测请求。样本过期后恢复默认优先级。
const samples = new Map<MusicPlatform, { ms: number; at: number }>();
function recent(platform: MusicPlatform) {
  const item = samples.get(platform);
  return item && Date.now() - item.at < 600000 ? item.ms : undefined;
}
export function recordLookup(platform: MusicPlatform, elapsed: number, ok: boolean) {
  const ms = ok ? Math.min(6000, elapsed) : 5000;
  samples.set(platform, { ms: (recent(platform) ?? ms) * .65 + ms * .35, at: Date.now() });
}
export function sourceDelay(platform: MusicPlatform) {
  const ms = recent(platform);
  return ms === undefined ? 900 : Math.round(Math.max(150, 1100 - ms * .5));
}
