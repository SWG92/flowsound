import type { MusicPlatform, Song } from "./types";
import { getPlayCount, playableSongs, songKey, type BlacklistEntry, type PlayCounts } from "./song-list";

export type Order = "original" | "reverse" | "title" | "artist" | "count" | "duration";
const collator = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" });
const normalize = (s: string) => s.normalize("NFKC").trim().toLowerCase();

// 歌曲按不可变对象使用。仅在首次搜索该对象时生成检索文本，列表释放后可随对象回收。
const labels = new WeakMap<Song, string>();
export function trackMatcher(query: string) {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  return (song: Song) => {
    if (!words.length) return true;
    let label = labels.get(song);
    if (label === undefined) {
      label = normalize([song.name, ...song.artists.map((a) => a.name), song.album?.name].join(" "));
      labels.set(song, label);
    }
    return words.every((word) => label.includes(word));
  };
}

export function libraryView(songs: Song[], blocked: readonly BlacklistEntry[], query: string,
  platform: MusicPlatform | "all", order: Order, counts: PlayCounts) {
  const matches = trackMatcher(query);
  const visible = playableSongs(songs, blocked);
  const tracks = visible.filter((s) => {
    if (platform !== "all" && (s.platform || "netease") !== platform) return false;
    return matches(s);
  });
  switch (order) {
    case "reverse": tracks.reverse(); break;
    case "title": tracks.sort((a, b) => collator.compare(a.name, b.name)); break;
    case "artist": tracks.sort((a, b) => collator.compare(a.artists[0]?.name ?? "", b.artists[0]?.name ?? "")); break;
    case "count": tracks.sort((a, b) => getPlayCount(counts, b) - getPlayCount(counts, a)); break;
    case "duration": tracks.sort((a, b) => b.duration - a.duration); break;
  }
  return { tracks, total: visible.length };
}

export function durationLabel(songs: Song[]) {
  const ms = songs.reduce((n, s) => n + (s.duration > 0 ? s.duration : 0), 0);
  if (!ms) return "";
  const minutes = Math.round(ms / 60000);
  if (!minutes) return "不足 1 分钟";
  const hours = Math.floor(minutes / 60);
  return [hours && hours + " 小时", minutes % 60 && minutes % 60 + " 分钟"].filter(Boolean).join(" ");
}

export function missingTracks(existing: Song[], incoming: Song[]) {
  const seen = new Set(existing.map(songKey));
  const added: Song[] = [];
  for (const item of incoming) {
    const key = songKey(item);
    if (seen.has(key)) continue;
    seen.add(key);
    const song = { ...item };
    delete song.url;
    added.push(song);
  }
  return added;
}
