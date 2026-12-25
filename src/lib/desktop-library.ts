import { isTauri, readDiskLibrary, writeDiskLibrary } from "./backend";
import {
  ALL_LIBRARY_KEYS,
  LIBRARY_DATA_KEYS,
  LIBRARY_META_KEY,
  parseLibraryMeta,
  reconcileLibrarySnapshots,
  serializeLibraryMeta,
  type LibraryMeta,
} from "./library-sync";

export type LibrarySnapshotProvider = () => Record<string, string> | null;
export type LibrarySnapshotHydrator = (snapshot: Record<string, string>) => void;

let customSnapshotProvider: LibrarySnapshotProvider | null = null;
let directSnapshotHydrator: LibrarySnapshotHydrator | null = null;
let inMemoryMetaRaw: string | null = null;

/**
 * 注册内存实时音乐库快照提供器与超配额直写恢复器（避免与 store.ts 循环依赖及动态分包警告）。
 * 注册后，即使曲库/歌单超过 WebView localStorage 5MB 配额，桌面端 SQLite 仍可 100% 无损落盘与恢复。
 */
export function registerLibrarySnapshotProvider(
  provider: LibrarySnapshotProvider | null,
  hydrator?: LibrarySnapshotHydrator | null
): void {
  customSnapshotProvider = provider;
  if (hydrator !== undefined) directSnapshotHydrator = hydrator;
}

export const registerLiveLibrarySnapshotGetter = registerLibrarySnapshotProvider;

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

function pickNewerMeta(a: LibraryMeta | null, b: LibraryMeta | null): LibraryMeta | null {
  if (!a) return b;
  if (!b) return a;
  if (b.updatedAt > a.updatedAt || (b.updatedAt === a.updatedAt && b.revision > a.revision)) {
    return b;
  }
  return a;
}

function readCurrentSnapshot(): Record<string, string> {
  const local = readLocalSnapshot();
  if (customSnapshotProvider) {
    try {
      const live = customSnapshotProvider();
      if (live && typeof live === "object") {
        for (const key of LIBRARY_DATA_KEYS) {
          if (typeof live[key] === "string") {
            local[key] = live[key];
          }
        }
        if (typeof live[LIBRARY_META_KEY] === "string") {
          local[LIBRARY_META_KEY] = live[LIBRARY_META_KEY];
        }
      }
    } catch { /* ignore */ }
  }
  const bestMeta = pickNewerMeta(
    parseLibraryMeta(local[LIBRARY_META_KEY]),
    parseLibraryMeta(inMemoryMetaRaw)
  );
  if (bestMeta) {
    local[LIBRARY_META_KEY] = serializeLibraryMeta(bestMeta);
  }
  return local;
}

function writeLocalSnapshot(snapshot: Record<string, string>): boolean {
  let quotaFailed = false;
  if (typeof snapshot[LIBRARY_META_KEY] === "string") {
    inMemoryMetaRaw = snapshot[LIBRARY_META_KEY];
  }
  if (typeof window === "undefined") return quotaFailed;
  for (const key of ALL_LIBRARY_KEYS) {
    if (typeof snapshot[key] === "string") {
      try {
        localStorage.setItem(key, snapshot[key]);
      } catch {
        quotaFailed = true;
      }
    }
  }
  return quotaFailed;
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
  const snapshot = readCurrentSnapshot();
  if (Object.keys(snapshot).length === 0) return;

  const fp = dataFingerprint(snapshot);
  if (fp !== lastSavedFingerprint) {
    const prevMeta = pickNewerMeta(
      parseLibraryMeta(snapshot[LIBRARY_META_KEY]),
      parseLibraryMeta(inMemoryMetaRaw)
    );
    const nextMeta = serializeLibraryMeta({
      updatedAt: Date.now(),
      revision: (prevMeta?.revision ?? 0) + 1,
    });
    snapshot[LIBRARY_META_KEY] = nextMeta;
    inMemoryMetaRaw = nextMeta;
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
 * app_data_dir/library.db (SQLite) 与 WebView 内存/localStorage：
 * 磁盘更新时绝不被旧 WebView 覆写；缺乏时间戳时执行无损增量合并。
 */
export async function initDesktopLibrarySync(onHydrated: () => void) {
  if (initialized || typeof window === "undefined" || !isTauri()) return;
  initialized = true;
  try {
    const [disk, local] = [await readDiskLibrary(), readCurrentSnapshot()];
    const result = reconcileLibrarySnapshots(local, disk);

    if (result.action === "use-disk") {
      const quotaFailed = writeLocalSnapshot(result.snapshot);
      lastSavedFingerprint = dataFingerprint(result.snapshot);
      window.dispatchEvent(new Event("flowsound:playlists-changed"));
      onHydrated();
      if (quotaFailed) {
        directSnapshotHydrator?.(result.snapshot);
      }
    } else if (result.action === "merged") {
      const quotaFailed = writeLocalSnapshot(result.snapshot);
      lastSavedFingerprint = dataFingerprint(result.snapshot);
      window.dispatchEvent(new Event("flowsound:playlists-changed"));
      onHydrated();
      if (quotaFailed) {
        directSnapshotHydrator?.(result.snapshot);
      }
      void writeDiskLibrary(result.snapshot).catch(() => {});
    } else if (result.action === "use-local") {
      writeLocalSnapshot(result.snapshot);
      lastSavedFingerprint = dataFingerprint(result.snapshot);
      void writeDiskLibrary(result.snapshot).catch(() => {});
    } else {
      if (typeof result.snapshot[LIBRARY_META_KEY] === "string") {
        inMemoryMetaRaw = result.snapshot[LIBRARY_META_KEY];
      }
      lastSavedFingerprint = dataFingerprint(local);
    }
  } catch { /* ignore */ }
}
