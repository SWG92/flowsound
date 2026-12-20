"use client";

import { getDesktop } from "./desktop";

const LIBRARY_KEYS = [
  "flowsound_playlists",
  "flowsound_favorite_songs",
  "flowsound_blacklist",
  "flowsound_blacklist_songs",
  "flowsound_history",
  "flowsound_play_counts",
] as const;

function hasMeaningfulData(map: Record<string, string | null | undefined>): boolean {
  for (const key of LIBRARY_KEYS) {
    const raw = map[key];
    if (!raw) continue;
    const trimmed = raw.trim();
    if (trimmed && trimmed !== "[]" && trimmed !== "{}" && trimmed !== "null") {
      return true;
    }
  }
  return false;
}

function readLocalSnapshot(): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof window === "undefined") return out;
  for (const key of LIBRARY_KEYS) {
    try {
      const raw = localStorage.getItem(key);
      if (typeof raw === "string") out[key] = raw;
    } catch { /* ignore */ }
  }
  return out;
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let initialized = false;

export function flushDesktopLibrarySave() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  const desktop = getDesktop();
  if (!desktop?.writeLibrary) return;
  const snapshot = readLocalSnapshot();
  if (Object.keys(snapshot).length > 0) {
    void desktop.writeLibrary(snapshot).catch(() => {});
  }
}

export function scheduleDesktopLibrarySave() {
  if (typeof window === "undefined" || !getDesktop()?.writeLibrary) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(flushDesktopLibrarySave, 400);
}

/**
 * 桌面端启动时同步本地文件（userData/library.json）与当前端口的 localStorage：
 * - 端口发生漂移（如 37120 被占切到 37121）导致 localStorage 为空时，自动从 library.json 恢复音乐库；
 * - 首次升级或本机已有数据时，立即把 localStorage 镜像写入 library.json。
 */
export async function initDesktopLibrarySync(onHydrated: () => void) {
  if (initialized || typeof window === "undefined") return;
  const desktop = getDesktop();
  if (!desktop?.readLibrary || !desktop?.writeLibrary) return;
  initialized = true;

  try {
    const [disk, local] = [await desktop.readLibrary(), readLocalSnapshot()];
    const localHas = hasMeaningfulData(local);
    const diskHas = !!disk && hasMeaningfulData(disk);

    if (!localHas && diskHas && disk) {
      for (const key of LIBRARY_KEYS) {
        if (typeof disk[key] === "string") {
          try {
            localStorage.setItem(key, disk[key]);
          } catch { /* ignore */ }
        }
      }
      window.dispatchEvent(new Event("flowsound:playlists-changed"));
      onHydrated();
    } else if (localHas) {
      void desktop.writeLibrary(local).catch(() => {});
    }
  } catch { /* ignore */ }
}
