import { recordLookup } from "./source-speed";
import type { Song, SearchResult, LyricLine, MusicPlatform } from "./types";
import { CLIENT_FETCH_TIMEOUT, CACHE_TTL, STORAGE_KEYS, DEFAULT_PLAYLIST_IDS, AUDIO_QUALITY } from "./constants";
import type { AudioQuality } from "./constants";
import { mergeSongs } from "./song-list";
import { parseLRC } from "./parse-lrc";

// 简单内存缓存
const cache = new Map<string, { data: unknown; time: number }>();
// 容量上限：长时间使用（大量搜索/点播）时不至于无限增长
const MAX_CACHE_ENTRIES = 200;

function getCached<T>(key: string): T | null {
  const entry = cache.get(key);
  if (entry && Date.now() - entry.time < CACHE_TTL) {
    return entry.data as T;
  }
  cache.delete(key);
  return null;
}

function setCache(key: string, data: unknown) {
  if (cache.size >= MAX_CACHE_ENTRIES) {
    // 淘汰最早插入的条目（Map 迭代按插入序）
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { data, time: Date.now() });
}

/** 清空内存中的接口缓存（搜索结果、歌曲地址、歌词等）。供设置页"清除缓存"调用。 */
export function clearApiCache() {
  cache.clear();
  pendingUrls.clear();
}

async function fetchJSON<T>(
  fn: string,
  params?: Record<string, string>,
  signal?: AbortSignal
): Promise<T> {
  const url = new URL("/api/music", window.location.origin);
  url.searchParams.set("fn", fn);
  if (params) {
    Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
  }
  const timeout = AbortSignal.timeout(CLIENT_FETCH_TIMEOUT);
  const res = await fetch(url.toString(), {
    signal: signal && AbortSignal.any ? AbortSignal.any([signal, timeout]) : timeout,
    // 绕过浏览器 HTTP 缓存：本层已有内存缓存（Map），HTTP 缓存属重复；
    // 且响应结构升级时（如新增字段）旧缓存会让客户端 30 分钟拿不到新结构
    cache: "no-store",
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `API error: ${res.status}`);
  }
  return res.json();
}

// ============ 搜索 ============

export async function searchSongs(
  keywords: string,
  page = 1,
  limit = 30,
  platform: MusicPlatform = "netease",
  signal?: AbortSignal
): Promise<SearchResult> {
  const cacheKey = `search:${platform}:${keywords}:${page}:${limit}`;
  const cached = getCached<SearchResult>(cacheKey);
  if (cached) return cached;

  const offset = (page - 1) * limit;
  const data = await fetchJSON<SearchResult>("search", {
    keywords,
    offset: String(offset),
    limit: String(limit),
    platform,
  }, signal);
  if (!Array.isArray(data?.songs)) throw new Error("无效的搜索响应");
  if (!data.limited) setCache(cacheKey, data);
  return data;
}

// ============ 全平台聚合搜索 ============

export async function searchAllPlatforms(
  keywords: string,
  page = 1,
  limit = 30,
  signal?: AbortSignal,
  onSource?: (songs: Song[]) => void,
  endPages: Partial<Record<MusicPlatform, number>> = {}
): Promise<SearchResult> {
  const all: MusicPlatform[] = ["kugou", "netease", "qq"];
  const platforms = all.filter((id) => page <= (endPages[id] ?? Infinity));
  const perPlatform = Math.ceil(limit / all.length);
  const results = await Promise.allSettled(
    platforms.map(async (p) => {
      const result = await searchSongs(keywords, page, perPlatform, p, signal);
      if (!signal?.aborted && result.songs.length) onSource?.(result.songs);
      return result;
    })
  );
  signal?.throwIfAborted();
  const failedPlatforms = platforms.filter((_, i) => results[i].status === "rejected");
  const successful = results.filter((r) => r.status === "fulfilled").map((r) => r.value);
  if (!successful.length) throw new Error("所有平台均未响应");

  // 每个平台独立缓存成功结果。重试时只请求缺失的平台，失败不会固化为空列表。
  return {
    songs: mergeSongs(...successful.map((r) => r.songs)).slice(0, limit),
    total: successful.reduce((sum, r) => sum + (r.total || 0), 0),
    hasMore: successful.some((r) => r.hasMore),
    failedPlatforms,
    limited: successful.some((r) => r.limited),
    exhaustedPlatforms: platforms.filter((_, i) => {
      const result = results[i];
      return result.status === "fulfilled" && !result.value.hasMore;
    }),
  };
}

// ============ 歌曲播放 URL ============

const pendingUrls = new Map<string, { fresh: boolean; promise: Promise<string> }>();

export async function getSongUrl(
  id: number | string,
  quality?: AudioQuality,
  platform: MusicPlatform = "netease",
  platformId?: string,
  fresh = false
): Promise<string> {
  const q = quality || getStoredQuality();
  const bitrate = AUDIO_QUALITY[q].bitrate;
  const pid = platformId || String(id);

  const cacheKey = `url:${platform}:${pid}:${bitrate}`;
  if (!fresh) {
    const cached = getCached<string>(cacheKey);
    if (cached) return cached;
  }

  const pending = pendingUrls.get(cacheKey);
  if (pending && (!fresh || pending.fresh)) return pending.promise;

  // 对于非网易云平台，发送 platformId
  const params: Record<string, string> = {
    id: platform !== "netease" ? pid : String(id),
    br: bitrate,
    platform,
  };
  if (platformId) params.platformId = platformId;

  if (fresh) {
    cache.delete(cacheKey);
    params.fresh = "1";
  }
  // 点击下一首复用未完成的预取。强制刷新后旧响应不得覆盖新地址。
  const started = performance.now();
  const promise = fetchJSON<{ data?: Array<{ url: string }>; url?: string }>("song/url", params)
    .then((data) => {
      const url = extractUrl(data);
      recordLookup(platform, performance.now() - started, !!url);
      if (url && pendingUrls.get(cacheKey)?.promise === promise) setCache(cacheKey, url);
      return url;
    }, (error) => {
      recordLookup(platform, performance.now() - started, false);
      throw error;
    }).finally(() => {
      if (pendingUrls.get(cacheKey)?.promise === promise) pendingUrls.delete(cacheKey);
    });
  pendingUrls.set(cacheKey, { fresh, promise });
  return promise;
}

function extractUrl(data: { data?: Array<{ url: string }>; url?: string }): string {
  if (data.data && Array.isArray(data.data)) {
    return data.data[0]?.url || "";
  }
  if (typeof data.url === "string") return data.url;
  return "";
}

// ============ 搜索联想 ============

export interface SearchSuggest {
  artists: { name: string; id: number }[];
  songs: { name: string; artist: string }[];
}

const EMPTY_SUGGEST: SearchSuggest = { artists: [], songs: [] };

/** 搜索联想（输入时实时建议）。失败静默返回空，不打扰输入。 */
export async function searchSuggest(keywords: string, signal?: AbortSignal): Promise<SearchSuggest> {
  const kw = keywords.trim();
  if (!kw) return EMPTY_SUGGEST;
  try {
    return await fetchJSON<SearchSuggest>("suggest", { keywords: kw }, signal);
  } catch {
    return EMPTY_SUGGEST;
  }
}

// ============ 歌词 ============

export async function getLyrics(
  id: number | string,
  platform: MusicPlatform = "netease",
  platformId?: string
): Promise<LyricLine[]> {
  const pid = platformId || String(id);
  const cacheKey = `lyric:${platform}:${pid}`;
  const cached = getCached<LyricLine[]>(cacheKey);
  if (cached) return cached;

  const params: Record<string, string> = {
    id: platform !== "netease" ? pid : String(id),
    platform,
  };
  if (platformId) params.platformId = platformId;

  // 新接口直接返回 LyricLine[]，旧接口返回 { lrc, tlyric }
  const data = await fetchJSON<LyricLine[] | {
    lrc: { lyric: string };
    tlyric?: { lyric: string };
  }>("lyric", params);

  if (Array.isArray(data)) {
    if (data.length) setCache(cacheKey, data);
    return data;
  }

  // 兼容旧的网易云格式（用共享 parseLRC 解析，含推广元信息行过滤）
  const lrc = data.lrc?.lyric || "";
  const tLrc = data.tlyric?.lyric || "";
  const result = parseLRC(lrc, tLrc);
  if (result.length) setCache(cacheKey, result);
  return result;
}

// ============ 存储 ============

function getStoredQuality(): AudioQuality {
  if (typeof window === "undefined") return "high";
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.audioQuality);
    if (!raw) return "high";
    // 设置页通过 saveToStorage 写入，值是 JSON 编码的（"smooth" 带引号），
    // 必须解析后再比较，否则带引号的字符串匹配不上 AUDIO_QUALITY 的键，
    // 会静默回落到默认音质（此前音质设置一直不生效就是这个原因）
    let value: unknown = raw;
    try {
      value = JSON.parse(raw);
    } catch {
      // 兼容可能存在的裸字符串
    }
    if (typeof value === "string" && value in AUDIO_QUALITY) {
      return value as AudioQuality;
    }
  } catch {
    // ignore
  }
  return "high";
}

// ============ 热门/歌单（始终用网易云） ============

const pendingPlaylists = new Map<string, Promise<Song[]>>();

export function getPlaylistSongs(id: string | number): Promise<Song[]> {
  const key = `netease:playlist:${id}`;
  const cached = getCached<Song[]>(key);
  if (cached) return Promise.resolve(cached);
  const pending = pendingPlaylists.get(key);
  if (pending) return pending;

  const request = fetchJSON<{
    result?: { tracks: Song[] };
    playlist?: { tracks: Song[] };
    partial?: boolean;
  }>("playlist/detail", { id: String(id), platform: "netease" }).then((data) => {
    const tracks = data.result?.tracks || data.playlist?.tracks;
    if (!Array.isArray(tracks) || !tracks.length) throw new Error("歌单暂无歌曲");
    const result = tracks.map((s: Song) => ({ ...s, platform: "netease" as const, platformId: String(s.id) }));
    if (!data.partial) setCache(key, result);
    return result;
  }).finally(() => pendingPlaylists.delete(key));
  pendingPlaylists.set(key, request);
  return request;
}

export async function getChartSongs(chart: keyof typeof DEFAULT_PLAYLIST_IDS) {
  return (await getPlaylistSongs(DEFAULT_PLAYLIST_IDS[chart])).slice(0, 50);
}

// 预加载（带上歌曲自己的平台信息，否则非网易云歌曲会查错平台）
export function prefetchSongUrl(song: Song) {
  const platform = (song.platform || "netease") as MusicPlatform;
  getSongUrl(song.id, undefined, platform, song.platformId).catch(() => {});
}
