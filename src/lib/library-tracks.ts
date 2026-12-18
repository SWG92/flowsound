import type { MusicPlatform, Song } from "./types";
import { playableSongs, songKey } from "./song-list";

export type Order = "original" | "reverse" | "title" | "artist" | "count" | "duration";
const collator = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" });
const normalize = (s: string) => s.normalize("NFKC").trim().toLowerCase();

export function libraryView(songs: Song[], blocked: number[], query: string,
  platform: MusicPlatform | "all", order: Order, counts: Record<number, number>) {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  const visible = playableSongs(songs, blocked);
  const tracks = visible.filter((s) => {
    if (platform !== "all" && (s.platform || "netease") !== platform) return false;
    if (!words.length) return true;
    const label = normalize([s.name, ...s.artists.map((a) => a.name), s.album?.name].join(" "));
    return words.every((word) => label.includes(word));
  });
  switch (order) {
    case "reverse": tracks.reverse(); break;
    case "title": tracks.sort((a, b) => collator.compare(a.name, b.name)); break;
    case "artist": tracks.sort((a, b) => collator.compare(a.artists[0]?.name ?? "", b.artists[0]?.name ?? "")); break;
    case "count": tracks.sort((a, b) => (counts[b.id] || 0) - (counts[a.id] || 0)); break;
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
