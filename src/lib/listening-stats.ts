import { getPlayCount, songKey, type PlayCounts } from "./song-list";
import type { MusicPlatform, Song } from "./types";

export interface TopArtistStat {
  id: number;
  name: string;
  picUrl?: string;
  plays: number;
  platform?: MusicPlatform;
}

export interface ListeningStats {
  totalPlays: number;
  uniqueTracks: number;
  totalMinutes: number;
  topArtists: TopArtistStat[];
  topTrack: { song: Song; plays: number } | null;
}

/**
 * 基于本机播放历史、收藏与累计播放次数计算听歌足迹画像（纯函数，无副作用）。
 */
export function computeListeningStats(
  history: Song[],
  counts: PlayCounts,
  favoriteSongs: Song[] = []
): ListeningStats {
  const knownByKey = new Map<string, Song>();
  for (const s of [...history, ...favoriteSongs]) {
    if (!s) continue;
    const k = songKey(s);
    if (!knownByKey.has(k)) knownByKey.set(k, s);
  }

  let totalPlays = 0;
  let totalDurationMs = 0;
  const countedKeys = new Set<string>();
  const artistMap = new Map<string, TopArtistStat>();
  let topTrack: { song: Song; plays: number } | null = null;

  for (const [k, song] of knownByKey) {
    const plays = getPlayCount(counts, song);
    if (plays <= 0) continue;
    countedKeys.add(k);
    totalPlays += plays;

    const dur = Number(song.duration);
    if (Number.isFinite(dur) && dur > 0) {
      totalDurationMs += Math.min(dur, 30 * 60 * 1000) * plays;
    }

    if (!topTrack || plays > topTrack.plays) {
      topTrack = { song, plays };
    }

    for (const a of song.artists || []) {
      const name = (a?.name || "").trim();
      if (!name) continue;
      const aKey = name.toLowerCase();
      const existing = artistMap.get(aKey);
      const isNetease = !song.platform || song.platform === "netease";
      if (existing) {
        existing.plays += plays;
        if (!existing.picUrl && a.picUrl) existing.picUrl = a.picUrl;
        if (existing.id === 0 && isNetease && a.id > 0) {
          existing.id = a.id;
          existing.platform = "netease";
        }
      } else {
        artistMap.set(aKey, {
          id: isNetease ? a.id || 0 : 0,
          name,
          picUrl: a.picUrl,
          plays,
          platform: song.platform || "netease",
        });
      }
    }
  }

  // 兼容不在当前 history/favorites 中的历史计数键（跳过重复的旧纯数字网易云键）
  for (const [rawKey, rawCount] of Object.entries(counts || {})) {
    const n = Number(rawCount);
    if (!Number.isFinite(n) || n <= 0) continue;
    if (countedKeys.has(rawKey)) continue;
    if (/^\d+$/.test(rawKey) && countedKeys.has(`netease:${rawKey}`)) continue;
    countedKeys.add(rawKey);
    totalPlays += Math.round(n);
  }

  const topArtists = [...artistMap.values()]
    .sort((a, b) => b.plays - a.plays)
    .slice(0, 3);

  return {
    totalPlays,
    uniqueTracks: Math.max(knownByKey.size, countedKeys.size),
    totalMinutes: Math.round(totalDurationMs / 60000),
    topArtists,
    topTrack,
  };
}
