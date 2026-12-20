import { isTauri, readDiskLibrary, writeDiskLibrary } from "./backend";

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
  if (!isTauri()) return;
  const snapshot = readLocalSnapshot();
  if (Object.keys(snapshot).length > 0) {
    void writeDiskLibrary(snapshot).catch(() => {});
  }
}

export function scheduleDesktopLibrarySave() {
  if (typeof window === "undefined" || !isTauri()) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(flushDesktopLibrarySave, 350);
}

/**
 * Tauri 桌面端启动时，同步 app_data_dir/library.json 与 WebView localStorage：
 * 若首次从 Electron 1.7.0 迁移过来（localStorage 为空但 library.json 已有数据），自动无损恢复全部音乐库。
 */
export async function initDesktopLibrarySync(onHydrated: () => void) {
  if (initialized || typeof window === "undefined" || !isTauri()) return;
  initialized = true;
  try {
    const [disk, local] = [await readDiskLibrary(), readLocalSnapshot()];
    const localHas = hasMeaningfulData(local);
    const diskHas = !!disk && hasMeaningfulData(disk);

    if (!localHas && diskHas && disk) {
      for (const key of LIBRARY_KEYS) {
        if (typeof disk[key] === "string") {
          try { localStorage.setItem(key, disk[key]); } catch { /* ignore */ }
        }
      }
      window.dispatchEvent(new Event("flowsound:playlists-changed"));
      onHydrated();
    } else if (localHas) {
      void writeDiskLibrary(local).catch(() => {});
    }
  } catch { /* ignore */ }
}
