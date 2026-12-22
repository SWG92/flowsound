import { STORAGE_KEYS } from "../constants";
import { useToastStore } from "../toast-store";
import { loadPlaylists, type Playlist } from "../playlists";
import type { Song } from "../types";

export function loadStorage<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

let lastQuotaWarnAt = 0;

export function saveStorage(key: string, value: unknown) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    const name = err instanceof DOMException ? err.name : (err as { name?: string } | null)?.name;
    if (name === "QuotaExceededError") {
      const now = Date.now();
      if (now - lastQuotaWarnAt >= 10_000) {
        lastQuotaWarnAt = now;
        useToastStore.getState().showToast(
          "本地存储空间不足，部分记录可能无法保存，建议导出备份或清理历史",
          "warning"
        );
      }
    }
  }
}

export function isSong(v: unknown): v is Song {
  const s = v as Partial<Song> | null;
  return !!s && Number.isFinite(s.id) && typeof s.name === "string" &&
    Array.isArray(s.artists) && s.artists.every((a) => typeof a?.name === "string");
}

export function validSongs(v: unknown): Song[] {
  return Array.isArray(v) ? v.filter(isSong) : [];
}

export function safePlaylists(): Playlist[] {
  try { return loadPlaylists(); } catch { return []; }
}

export function loadBlacklistSongs(): Song[] {
  return validSongs(loadStorage(STORAGE_KEYS.blacklistSongs, []));
}

/** 去掉临时播放地址，避免过期 URL 被持久化 */
export function stripUrl(song: Song): Song {
  const clean = { ...song };
  delete clean.url;
  return clean;
}
