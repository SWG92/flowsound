import type { Playlist } from "./playlists";
import { isSongKey, songKey, type BlacklistEntry, type PlayCounts } from "./song-list";
import type { Song } from "./types";

const MAGIC = "flowsound-backup";
const VERSION = 2;

// 保留旧文件的字段名。只允许这六个字段写入存储，不接受文件指定的其他键。
type Library = {
  flowsound_playlists: Playlist[];
  flowsound_favorite_songs: Song[];
  flowsound_blacklist: BlacklistEntry[];
  flowsound_blacklist_songs: Song[];
  flowsound_history: Song[];
  flowsound_play_counts: PlayCounts;
};
const keys = [
  "flowsound_playlists", "flowsound_favorite_songs", "flowsound_blacklist",
  "flowsound_blacklist_songs", "flowsound_history", "flowsound_play_counts",
] as const;

type LibraryStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export class BackupError extends Error {}

function check(valid: unknown): asserts valid {
  if (!valid) throw new BackupError("备份内容有误，请重新导出后再试");
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function integer(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function array(value: unknown = []): unknown[] {
  check(Array.isArray(value));
  return value;
}

// 只保留播放器识别的元数据。临时播放链接会过期，外部文件也不应指定任意媒体地址。
function song(value: unknown): Song {
  check(record(value));
  const { id, name, artists, album, duration = 0, fee, platform, platformId, qualities, mvId } = value;
  check(integer(id) && typeof name === "string" && !!name.trim() && Array.isArray(artists));
  check(integer(duration) && (fee == null || integer(fee)) && (mvId == null || integer(mvId)));
  check(platform === undefined || platform === "netease" || platform === "qq" || platform === "kugou" || platform === "local" || platform === "custom");
  check(platformId === undefined || (typeof platformId === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(platformId)));
  check(!platform || platform === "netease" || platformId);
  check(qualities === undefined || (Array.isArray(qualities) && qualities.every(
    (q) => q === "smooth" || q === "standard" || q === "high" || q === "lossless"
  )));
  check(album == null || record(album));
  const { id: albumId = 0, name: title = "", picUrl = "" } = album ?? {};
  check(integer(albumId) && typeof title === "string" && (picUrl === null || typeof picUrl === "string"));
  // 封面只允许三个音源使用的图片域名，避免导入后向其他网站发出请求。
  const cover = picUrl && /^https?:\/\/(?:[\w-]+\.)*(?:music\.126\.net|qq\.com|qpic\.cn|kugou\.com)\//i.test(picUrl)
    ? picUrl : "";
  return {
    id, name, duration, platform, platformId, qualities, fee: fee ?? undefined, mvId: mvId ?? undefined,
    album: { id: albumId, name: title, picUrl: cover },
    artists: artists.map((artist: unknown) => {
      check(record(artist) && typeof artist.name === "string");
      const artistId = artist.id ?? 0;
      check(integer(artistId));
      return { id: artistId, name: artist.name };
    }),
  };
}

function validate(data: Record<string, unknown>): Library {
  const counts = data.flowsound_play_counts === undefined ? {} : data.flowsound_play_counts;
  check(record(counts));
  const plays: PlayCounts = {};
  for (const [id, count] of Object.entries(counts)) {
    const validKey = (/^(0|[1-9]\d*)$/.test(id) && integer(Number(id))) || isSongKey(id);
    check(validKey && integer(count));
    plays[id] = count;
  }
  const ids = array(data.flowsound_blacklist);
  check(ids.every((v): v is BlacklistEntry => integer(v) || isSongKey(v)));
  return {
    flowsound_favorite_songs: array(data.flowsound_favorite_songs).map(song),
    flowsound_history: array(data.flowsound_history).map(song),
    flowsound_blacklist: ids,
    flowsound_blacklist_songs: array(data.flowsound_blacklist_songs).map(song),
    flowsound_play_counts: plays,
    flowsound_playlists: array(data.flowsound_playlists).map((p) => {
      check(record(p) && typeof p.id === "string" && !!p.id && typeof p.name === "string" && !!p.name.trim());
      const { createdAt = 0, songs } = p;
      check(integer(createdAt) && Array.isArray(songs));
      return { id: p.id, name: p.name, createdAt, songs: songs.map(song) };
    }),
  };
}

export function readLibrary(storage: LibraryStorage) {
  const original = new Map<keyof Library, string | null>();
  const values: Record<string, unknown> = {};
  try {
    for (const key of keys) {
      const raw = storage.getItem(key);
      original.set(key, raw);
      if (raw !== null) values[key] = JSON.parse(raw);
    }
    return { original, data: validate(values) };
  } catch {
    throw new BackupError("本机音乐库无法读取，请检查浏览器存储权限和已有数据");
  }
}

export function exportBackup(data: Library) {
  // 移出黑名单只删除 ID/组合键，旧的歌曲详情可能仍在本地，不应随文件迁移。
  const active = new Set(data.flowsound_blacklist);
  return JSON.stringify({
    magic: MAGIC, version: VERSION, exportedAt: new Date().toISOString(), ...data,
    flowsound_blacklist_songs: data.flowsound_blacklist_songs.filter((s) => active.has(songKey(s)) || active.has(s.id)),
  });
}

export function parseBackup(text: string) {
  const raw: unknown = JSON.parse(text);
  if (!record(raw) || raw.magic !== MAGIC) throw new BackupError("请选择 FlowSound 导出的 JSON 备份文件");
  if (raw.version !== undefined && raw.version !== VERSION) throw new BackupError("暂不支持此备份版本");
  const data = validate(raw);
  const legacyBlacklist = raw.version === undefined && raw.flowsound_blacklist === undefined
    && data.flowsound_blacklist_songs.length > 0;
  return { data, legacyBlacklist };
}

// 本机顺序和元数据优先，按平台与原生 ID 组合键去重，重复导入相同文件不再新增条目。
function appendSongs(current: Song[], incoming: Song[], limit = Infinity) {
  const result = [...current];
  const seen = new Set(current.map(songKey));
  for (const item of incoming) {
    if (result.length >= limit) break;
    const key = songKey(item);
    if (seen.has(key)) continue;
    result.push(item);
    seen.add(key);
  }
  return result;
}

export function previewMerge(local: Library, backup: ReturnType<typeof parseBackup>, historyLimit: number, includeLegacy = false) {
  const incoming = backup.data;
  const playlists = local.flowsound_playlists.map((p) => ({ ...p }));
  const byId = new Map(playlists.map((p) => [p.id, p]));
  const byName = new Map(playlists.map((p) => [p.name, p]));
  const pending = new Map<Playlist, Song[]>();
  for (const p of incoming.flowsound_playlists) {
    let dest = byId.get(p.id) ?? byName.get(p.name);
    if (!dest) {
      dest = { ...p, songs: [] };
      playlists.push(dest);
      byName.set(dest.name, dest);
    }
    byId.set(p.id, dest);
    const songs = pending.get(dest) ?? [];
    for (const item of p.songs) songs.push(item);
    pending.set(dest, songs);
  }
  let tracks = 0;
  for (const [dest, songs] of pending) {
    const merged = appendSongs(dest.songs, songs);
    tracks += merged.length - dest.songs.length;
    dest.songs = merged;
  }

  const favorites = appendSongs(local.flowsound_favorite_songs, incoming.flowsound_favorite_songs);
  const history = appendSongs(local.flowsound_history, incoming.flowsound_history, historyLimit);
  const active = new Set(incoming.flowsound_blacklist);
  const blocked = incoming.flowsound_blacklist_songs.filter((s) =>
    backup.legacyBlacklist ? includeLegacy : (active.has(songKey(s)) || active.has(s.id))
  );
  const ids = new Set<BlacklistEntry>(local.flowsound_blacklist);
  const before = ids.size;
  for (const item of blocked) {
    const key = songKey(item);
    if (ids.has(key) || ids.has(item.id)) continue;
    ids.add(active.has(key) ? key : item.id);
  }

  // 听歌排行与播放器同样限制在 300 首。保留本地记录，重复计数取大值。
  const plays: PlayCounts = { ...local.flowsound_play_counts };
  let slots = 300 - Object.keys(plays).length;
  let counts = 0;
  for (const [key, value] of Object.entries(incoming.flowsound_play_counts).sort((a, b) => b[1] - a[1])) {
    if (value <= (plays[key] ?? 0)) continue;
    if (plays[key] === undefined) {
      if (slots <= 0) continue;
      slots--;
    }
    plays[key] = value;
    counts++;
  }
  const data: Library = {
    flowsound_playlists: playlists,
    flowsound_favorite_songs: favorites,
    flowsound_history: history,
    flowsound_blacklist: [...ids],
    flowsound_blacklist_songs: appendSongs(local.flowsound_blacklist_songs, blocked),
    flowsound_play_counts: plays,
  };
  const changes = {
    playlists: playlists.length - local.flowsound_playlists.length, tracks,
    favorites: favorites.length - local.flowsound_favorite_songs.length,
    history: history.length - local.flowsound_history.length,
    blacklist: ids.size - before, counts,
  };
  return { changes, data, hasChanges: Object.values(changes).some(Boolean) };
}

export function applyMerge(
  storage: LibraryStorage,
  local: ReturnType<typeof readLibrary>,
  merged: Library,
  beforeWrite?: (local: ReturnType<typeof readLibrary>) => void
) {
  // 预览期间可能自动切歌或在其他标签页编辑。出现变化时让用户重新确认。
  for (const [key, raw] of local.original) {
    if (storage.getItem(key) !== raw) throw new BackupError("本机音乐库已变化，请重新选择备份文件");
  }
  if (Object.values(local.data).some((items) => Object.keys(items).length > 0)) beforeWrite?.(local);
  const written: (keyof Library)[] = [];
  try {
    for (const key of keys) {
      const next = JSON.stringify(merged[key]);
      if (next === JSON.stringify(local.data[key])) continue;
      storage.setItem(key, next);
      written.push(key);
    }
  } catch {
    let failed = false;
    for (const key of written.reverse()) {
      try {
        const raw = local.original.get(key);
        if (raw == null) storage.removeItem(key);
        else storage.setItem(key, raw);
      } catch {
        failed = true;
      }
    }
    if (failed) throw new BackupError("导入未完成，部分数据未能撤销。请核对本机音乐库与备份文件");
    throw new BackupError("保存失败，已撤销导入。请检查浏览器存储空间和权限");
  }
}
