import { STORAGE_KEYS } from "./constants";
import { scheduleDesktopLibrarySave } from "./desktop-library";
import type { Song } from "./types";

export interface Playlist {
  id: string;
  name: string;
  songs: Song[];
  createdAt: number;
}

const changed = "flowsound:playlists-changed";

export function loadPlaylists(): Playlist[] {
  const items = JSON.parse(localStorage.getItem(STORAGE_KEYS.playlists) ?? "[]");
  if (!Array.isArray(items) || !items.every((p) => typeof p?.id === "string" && typeof p.name === "string" &&
    Array.isArray(p.songs) && p.songs.every((s: Song) => Number.isFinite(s?.id) && typeof s.name === "string" &&
      Array.isArray(s.artists) && s.artists.every((a) => typeof a?.name === "string")))) {
    throw new Error("歌单格式无效");
  }
  return items;
}

export function writePlaylists(items: Playlist[]) {
  try {
    localStorage.setItem(STORAGE_KEYS.playlists, JSON.stringify(items));
  } catch { /* ignore quota errors */ }
  window.dispatchEvent(new Event(changed));
  scheduleDesktopLibrarySave();
}

export function subscribePlaylists(refresh: () => void) {
  const sync = (e: StorageEvent) => {
    if (e.key === null || e.key === STORAGE_KEYS.playlists) refresh();
  };
  window.addEventListener(changed, refresh);
  window.addEventListener("storage", sync);
  return () => {
    window.removeEventListener(changed, refresh);
    window.removeEventListener("storage", sync);
  };
}
