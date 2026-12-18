import type { Song } from "./types";

export function songKey(song: Song) {
  return `${song.platform || "netease"}:${song.platformId || song.id}`;
}

// 仅合并标题、完整歌手集合相同的版本，保留 Live、翻唱、伴奏等标题差异。
function versionKey(song: Song) {
  const normalize = (s: string) => s.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
  const artists = (song.artists || []).map((a) => normalize(a.name)).filter(Boolean).sort();
  return artists.length ? JSON.stringify([normalize(song.name), artists]) : String(song.id);
}

/** 按来源优先级保序合并。上游同一首歌跨页返回时，标题也可能发生变化。 */
export function mergeSongs(...lists: Song[][]): Song[] {
  const ids = new Set<string>();
  const versions = new Set<string>();
  const merged: Song[] = [];
  for (const list of lists) {
    for (const song of list) {
      if (song.fee === 1 || ids.has(songKey(song))) continue;
      const key = versionKey(song);
      if (versions.has(key)) continue;
      ids.add(songKey(song));
      versions.add(key);
      merged.push(song);
    }
  }
  return merged;
}

export function readBlacklist(): number[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem("flowsound_blacklist") || "[]");
    return Array.isArray(ids) ? ids.filter(Number.isSafeInteger) : [];
  } catch {
    return [];
  }
}

export function playableSongs(songs: Song[], blacklist = readBlacklist()): Song[] {
  const blocked = new Set(blacklist);
  return songs.filter((song) => song.fee !== 1 && !blocked.has(song.id));
}
