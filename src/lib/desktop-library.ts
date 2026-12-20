import { isTauri, readDiskLibrary, writeDiskLibrary } from "./backend";
import {
  ALL_LIBRARY_KEYS,
  LIBRARY_DATA_KEYS,
  LIBRARY_META_KEY,
  parseLibraryMeta,
  reconcileLibrarySnapshots,
  serializeLibraryMeta,
} from "./library-sync";

function readLocalSnapshot(): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof window === "undefined") return out;
  for (const key of ALL_LIBRARY_KEYS) {
    try {
      const raw = localStorage.getItem(key);
      if (typeof raw === "string") out[key] = raw;
    } catch { /* ignore */ }
  }
  return out;
}

function writeLocalSnapshot(snapshot: Record<string, string>) {
  if (typeof window === "undefined") return;
  for (const key of ALL_LIBRARY_KEYS) {
    if (typeof snapshot[key] === "string") {
      try { localStorage.setItem(key, snapshot[key]); } catch { /* ignore */ }
    }
  }
}

function dataFingerprint(snapshot: Record<string, string>): string {
  return LIBRARY_DATA_KEYS.map((k) => snapshot[k] ?? "").join("\u0000");
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let initialized = false;
let lastSavedFingerprint = "";

export function flushDesktopLibrarySave() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (!isTauri()) return;
  const snapshot = readLocalSnapshot();
  if (Object.keys(snapshot).length === 0) return;

  const fp = dataFingerprint(snapshot);
  if (fp !== lastSavedFingerprint) {
    const prevMeta = parseLibraryMeta(snapshot[LIBRARY_META_KEY]);
    const nextMeta = serializeLibraryMeta({
      updatedAt: Date.now(),
      revision: (prevMeta?.revision ?? 0) + 1,
    });
    snapshot[LIBRARY_META_KEY] = nextMeta;
    try { localStorage.setItem(LIBRARY_META_KEY, nextMeta); } catch { /* ignore */ }
    lastSavedFingerprint = fp;
  }

  void writeDiskLibrary(snapshot).catch(() => {});
}

export function scheduleDesktopLibrarySave() {
  if (typeof window === "undefined" || !isTauri()) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(flushDesktopLibrarySave, 350);
}

/**
 * Tauri 桌面端启动时，基于 flowsound_library_meta（updatedAt + revision）安全对账
 * app_data_dir/library.json 与 WebView localStorage：
 * 磁盘更新时绝不被旧 WebView 覆写；缺乏时间戳时执行无损增量合并。
 */
export async function initDesktopLibrarySync(onHydrated: () => void) {
  if (initialized || typeof window === "undefined" || !isTauri()) return;
  initialized = true;
  try {
    const [disk, local] = [await readDiskLibrary(), readLocalSnapshot()];
    const result = reconcileLibrarySnapshots(local, disk);

    if (result.action === "use-disk") {
      writeLocalSnapshot(result.snapshot);
      lastSavedFingerprint = dataFingerprint(result.snapshot);
      window.dispatchEvent(new Event("flowsound:playlists-changed"));
      onHydrated();
    } else if (result.action === "merged") {
      writeLocalSnapshot(result.snapshot);
      lastSavedFingerprint = dataFingerprint(result.snapshot);
      window.dispatchEvent(new Event("flowsound:playlists-changed"));
      onHydrated();
      void writeDiskLibrary(result.snapshot).catch(() => {});
    } else if (result.action === "use-local") {
      writeLocalSnapshot(result.snapshot);
      lastSavedFingerprint = dataFingerprint(result.snapshot);
      void writeDiskLibrary(result.snapshot).catch(() => {});
    } else {
      lastSavedFingerprint = dataFingerprint(local);
    }
  } catch { /* ignore */ }
}
