import { songKey } from "../song-list";
import type { Song } from "../types";

// 10 分钟死链熔断缓存：已知无法播放的歌曲不反复卡顿重试，毫秒跳过
const DEAD_TTL_MS = 10 * 60 * 1000;
const deadTracks = new Map<string, number>();

export function rememberDeadTrack(key: string) {
  deadTracks.set(key, Date.now());
}

export function isTrackDead(song: Song): boolean {
  const key = songKey(song);
  const ts = deadTracks.get(key);
  if (!ts) return false;
  if (Date.now() - ts > DEAD_TTL_MS) {
    deadTracks.delete(key);
    return false;
  }
  return true;
}

export function forgetDeadTracks() {
  deadTracks.clear();
}
