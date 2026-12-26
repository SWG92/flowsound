import type { Song } from "./types";

export type BlacklistEntry = number | string;
export type PlayCounts = Record<string, number>;

const SONG_KEY_RE = /^(?:netease|qq|kugou|kuwo|migu|bilibili|local|custom):[a-zA-Z0-9_-]{1,128}$/;

export function songKey(song: Song) {
  return `${song.platform || "netease"}:${song.platformId || song.id}`;
}

export function isSongKey(value: unknown): value is string {
  return typeof value === "string" && SONG_KEY_RE.test(value);
}

export function isBlocked(song: Song, blacklist: readonly BlacklistEntry[] | ReadonlySet<BlacklistEntry>): boolean {
  const key = songKey(song);
  if ("has" in blacklist) return blacklist.has(key) || blacklist.has(song.id);
  return blacklist.includes(key) || blacklist.includes(song.id);
}

export function getPlayCount(counts: PlayCounts, song: Song): number {
  return counts[songKey(song)] ?? counts[String(song.id)] ?? 0;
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

export function readBlacklist(): BlacklistEntry[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem("flowsound_blacklist") || "[]");
    return Array.isArray(ids)
      ? ids.filter((v): v is BlacklistEntry => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0) || isSongKey(v))
      : [];
  } catch {
    return [];
  }
}

export function playableSongs(songs: Song[], blacklist: readonly BlacklistEntry[] = readBlacklist()): Song[] {
  const blocked = new Set(blacklist);
  return songs.filter((song) => song.fee !== 1 && !isBlocked(song, blocked));
}
