import { MAX_HISTORY } from "./constants";
import { songKey, type BlacklistEntry, type PlayCounts } from "./song-list";
import type { Playlist } from "./playlists";
import type { Song } from "./types";

export const LIBRARY_DATA_KEYS = [
  "flowsound_playlists",
  "flowsound_favorite_songs",
  "flowsound_blacklist",
  "flowsound_blacklist_songs",
  "flowsound_history",
  "flowsound_play_counts",
] as const;

export const LIBRARY_META_KEY = "flowsound_library_meta";

export const ALL_LIBRARY_KEYS = [...LIBRARY_DATA_KEYS, LIBRARY_META_KEY] as const;

export interface LibraryMeta {
  updatedAt: number;
  revision: number;
}

export type LibrarySnapshot = Record<string, string | null | undefined>;

export interface ReconcileResult {
  action: "noop" | "use-disk" | "use-local" | "merged";
  snapshot: Record<string, string>;
  reason: string;
}

export function parseLibraryMeta(raw?: string | null): LibraryMeta | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<LibraryMeta>;
    if (
      typeof parsed?.updatedAt === "number" &&
      Number.isFinite(parsed.updatedAt) &&
      parsed.updatedAt >= 0 &&
      typeof parsed?.revision === "number" &&
      Number.isSafeInteger(parsed.revision) &&
      parsed.revision >= 0
    ) {
      return { updatedAt: parsed.updatedAt, revision: parsed.revision };
    }
  } catch { /* ignore */ }
  return null;
}

export function serializeLibraryMeta(meta: LibraryMeta): string {
  return JSON.stringify({
    updatedAt: Math.max(0, Math.round(meta.updatedAt)),
    revision: Math.max(0, Math.floor(meta.revision)),
  });
}

export function hasMeaningfulLibrary(map: LibrarySnapshot | null | undefined): boolean {
  if (!map) return false;
  for (const key of LIBRARY_DATA_KEYS) {
    const raw = map[key];
    if (!raw) continue;
    const trimmed = raw.trim();
    if (trimmed && trimmed !== "[]" && trimmed !== "{}" && trimmed !== "null") {
      return true;
    }
  }
  return false;
}

function copyDataKeys(src: LibrarySnapshot): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of LIBRARY_DATA_KEYS) {
    const raw = src[key];
    if (typeof raw === "string") out[key] = raw;
  }
  return out;
}

function dataContentEqual(a: LibrarySnapshot, b: LibrarySnapshot): boolean {
  for (const key of LIBRARY_DATA_KEYS) {
    const av = typeof a[key] === "string" ? a[key]!.trim() : "";
    const bv = typeof b[key] === "string" ? b[key]!.trim() : "";
    if (av !== bv) return false;
  }
  return true;
}

function safeParseArray<T>(raw?: string | null): T[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function safeParseCounts(raw?: string | null): PlayCounts {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: PlayCounts = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === "number" && Number.isSafeInteger(v) && v >= 0) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

function isSongLike(v: unknown): v is Song {
  const s = v as Partial<Song> | null;
  return !!s && Number.isFinite(s.id) && typeof s.name === "string" && Array.isArray(s.artists);
}

function appendUniqueSongs(base: Song[], incoming: Song[], limit = Infinity): Song[] {
  const out: Song[] = [];
  const seen = new Set<string>();
  for (const list of [base, incoming]) {
    for (const item of list) {
      if (out.length >= limit) return out;
      if (!isSongLike(item)) continue;
      const k = songKey(item);
      if (seen.has(k)) continue;
      seen.add(k);
      const clean: Song = { ...item };
      delete clean.url;
      out.push(clean);
    }
  }
  return out;
}

function mergePlaylists(base: Playlist[], incoming: Playlist[]): Playlist[] {
  const result = base
    .filter((p) => p && typeof p.id === "string" && typeof p.name === "string" && Array.isArray(p.songs))
    .map((p) => ({ ...p, songs: appendUniqueSongs(p.songs, []) }));
  const byId = new Map(result.map((p) => [p.id, p]));
  const byName = new Map(result.map((p) => [p.name, p]));

  for (const p of incoming) {
    if (!p || typeof p.id !== "string" || typeof p.name !== "string" || !Array.isArray(p.songs)) continue;
    let dest = byId.get(p.id) ?? byName.get(p.name);
    if (!dest) {
      dest = { ...p, songs: appendUniqueSongs(p.songs, []) };
      result.push(dest);
      byId.set(dest.id, dest);
      byName.set(dest.name, dest);
    } else {
      dest.songs = appendUniqueSongs(dest.songs, p.songs);
    }
  }
  return result;
}

function mergeSnapshotsData(primary: LibrarySnapshot, secondary: LibrarySnapshot): Record<string, string> {
  const favs = appendUniqueSongs(
    safeParseArray<Song>(primary.flowsound_favorite_songs),
    safeParseArray<Song>(secondary.flowsound_favorite_songs)
  );
  const hist = appendUniqueSongs(
    safeParseArray<Song>(primary.flowsound_history),
    safeParseArray<Song>(secondary.flowsound_history),
    MAX_HISTORY
  );
  const pls = mergePlaylists(
    safeParseArray<Playlist>(primary.flowsound_playlists),
    safeParseArray<Playlist>(secondary.flowsound_playlists)
  );

  const blSet = new Set<BlacklistEntry>();
  for (const list of [
    safeParseArray<BlacklistEntry>(primary.flowsound_blacklist),
    safeParseArray<BlacklistEntry>(secondary.flowsound_blacklist),
  ]) {
    for (const id of list) {
      if (typeof id === "number" || typeof id === "string") blSet.add(id);
    }
  }
  const blSongs = appendUniqueSongs(
    safeParseArray<Song>(primary.flowsound_blacklist_songs),
    safeParseArray<Song>(secondary.flowsound_blacklist_songs)
  );

  const countsA = safeParseCounts(primary.flowsound_play_counts);
  const countsB = safeParseCounts(secondary.flowsound_play_counts);
  const mergedCounts: PlayCounts = { ...countsA };
  for (const [k, v] of Object.entries(countsB)) {
    if (v > (mergedCounts[k] ?? 0)) mergedCounts[k] = v;
  }
  const trimmedCounts = Object.fromEntries(
    Object.entries(mergedCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 300)
  );

  return {
    flowsound_playlists: JSON.stringify(pls),
    flowsound_favorite_songs: JSON.stringify(favs),
    flowsound_blacklist: JSON.stringify([...blSet]),
    flowsound_blacklist_songs: JSON.stringify(blSongs),
    flowsound_history: JSON.stringify(hist),
    flowsound_play_counts: JSON.stringify(trimmedCounts),
  };
}

function entryCount(map: LibrarySnapshot, key: string): number {
  return safeParseArray(map[key]).length;
}

/**
 * 双端音乐库对账决策（WebView localStorage ↔ 桌面磁盘 library.json）：
 * - 单边有数据：直接采用有数据的一方；
 * - 内容一致：noop，避免启动无意义写盘；
 * - 双方带 meta 时间戳：优先采用更新的一方（磁盘更新绝不被旧 WebView 覆写）；
 * - 缺少 meta（如旧版升级首次启动）或存在无时间戳的数据缩水风险：无损增量合并并生成新 meta。
 */
export function reconcileLibrarySnapshots(
  local: LibrarySnapshot,
  disk: LibrarySnapshot | null | undefined,
  now = Date.now()
): ReconcileResult {
  const localHas = hasMeaningfulLibrary(local);
  const diskHas = hasMeaningfulLibrary(disk);

  if (!localHas && !diskHas) {
    return { action: "noop", snapshot: {}, reason: "both-empty" };
  }

  if (!localHas && diskHas && disk) {
    const snap = copyDataKeys(disk);
    const meta = parseLibraryMeta(disk[LIBRARY_META_KEY]);
    snap[LIBRARY_META_KEY] = serializeLibraryMeta(meta ?? { updatedAt: now, revision: 1 });
    return { action: "use-disk", snapshot: snap, reason: "local-empty-restore-disk" };
  }

  if (localHas && !diskHas) {
    const snap = copyDataKeys(local);
    const meta = parseLibraryMeta(local[LIBRARY_META_KEY]);
    snap[LIBRARY_META_KEY] = serializeLibraryMeta(meta ?? { updatedAt: now, revision: 1 });
    return { action: "use-local", snapshot: snap, reason: "disk-empty-seed-local" };
  }

  const diskMap = disk!;
  const localMeta = parseLibraryMeta(local[LIBRARY_META_KEY]);
  const diskMeta = parseLibraryMeta(diskMap[LIBRARY_META_KEY]);

  if (dataContentEqual(local, diskMap)) {
    const bestMeta =
      diskMeta && (!localMeta || diskMeta.updatedAt > localMeta.updatedAt || (diskMeta.updatedAt === localMeta.updatedAt && diskMeta.revision > localMeta.revision))
        ? diskMeta
        : localMeta ?? { updatedAt: now, revision: 1 };
    const snap = copyDataKeys(local);
    snap[LIBRARY_META_KEY] = serializeLibraryMeta(bestMeta);
    return { action: "noop", snapshot: snap, reason: "already-in-sync" };
  }

  if (localMeta && diskMeta) {
    if (
      diskMeta.updatedAt > localMeta.updatedAt ||
      (diskMeta.updatedAt === localMeta.updatedAt && diskMeta.revision > localMeta.revision)
    ) {
      const snap = copyDataKeys(diskMap);
      snap[LIBRARY_META_KEY] = serializeLibraryMeta(diskMeta);
      return { action: "use-disk", snapshot: snap, reason: "disk-newer-meta" };
    }
    if (
      localMeta.updatedAt > diskMeta.updatedAt ||
      (localMeta.updatedAt === diskMeta.updatedAt && localMeta.revision > diskMeta.revision)
    ) {
      const snap = copyDataKeys(local);
      snap[LIBRARY_META_KEY] = serializeLibraryMeta(localMeta);
      return { action: "use-local", snapshot: snap, reason: "local-newer-meta" };
    }
  }

  // 至少一方缺少 meta，或者时间/版本号完全一致但内容不同 → 无损增量合并，防止旧数据覆写新数据
  const localFav = entryCount(local, "flowsound_favorite_songs");
  const diskFav = entryCount(diskMap, "flowsound_favorite_songs");
  const localPl = entryCount(local, "flowsound_playlists");
  const diskPl = entryCount(diskMap, "flowsound_playlists");
  const primary = diskFav > localFav || diskPl > localPl ? diskMap : local;
  const secondary = primary === diskMap ? local : diskMap;
  const merged = mergeSnapshotsData(primary, secondary);
  const nextRevision = Math.max(localMeta?.revision ?? 0, diskMeta?.revision ?? 0) + 1;
  merged[LIBRARY_META_KEY] = serializeLibraryMeta({ updatedAt: now, revision: nextRevision });
  return { action: "merged", snapshot: merged, reason: "lossless-merge" };
}
