import type {
  AlbumDetail,
  AlbumTarget,
  ArtistDetail,
  ArtistTarget,
  CloudPlaylistDetail,
  CloudPlaylistSummary,
  DownloadedRecord,
  DownloadsSummary,
  LibraryStorageInfo,
  LyricLine,
  MusicPlatform,
  PlatformHealthSnapshot,
  ResolvedAudio,
  SearchResult,
  Song,
  SourcesConfig,
  SuggestResult,
} from "./types";
import { APP_INFO, AUDIO_QUALITY, type AudioQuality } from "./constants";

export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

// ==================== 窗口与桌面壳能力 ====================

export async function getAppVersion(): Promise<string> {
  if (!isTauri()) return APP_INFO.version;
  return tauriInvoke<string>("app_version");
}

export async function getStreamBase(): Promise<string> {
  if (!isTauri()) return "";
  return tauriInvoke<string>("get_stream_base");
}

export async function windowMinimize(): Promise<void> {
  if (!isTauri()) return;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  await getCurrentWindow().minimize();
}

export async function windowToggleMax(): Promise<boolean> {
  if (!isTauri()) return false;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  const win = getCurrentWindow();
  await win.toggleMaximize();
  return win.isMaximized();
}

export async function windowIsMaximized(): Promise<boolean> {
  if (!isTauri()) return false;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  return getCurrentWindow().isMaximized();
}

export async function windowStartDragging(): Promise<void> {
  if (!isTauri()) return;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  await getCurrentWindow().startDragging();
}

export async function windowClose(): Promise<void> {
  if (!isTauri()) return;
  await tauriInvoke<void>("window_close_action");
}

export async function setMiniMode(enabled: boolean): Promise<boolean> {
  if (!isTauri()) return false;
  return tauriInvoke<boolean>("set_mini_mode", { enabled });
}

export function setTrayState(playing: boolean, title: string): void {
  if (!isTauri()) return;
  void tauriInvoke<void>("set_tray_state", { playing, title }).catch(() => {});
}

export interface DesktopLyricsPayload {
  songName: string;
  artist: string;
  playing: boolean;
  line: string;
  trans: string;
  nextLine: string;
  syllables?: { time: number; duration?: number; text: string }[];
  endTime?: number;
  lyricTime?: number;
  sentAtMs?: number;
  speed?: number;
}

export interface DesktopLyricsState {
  visible: boolean;
  locked: boolean;
  payload: DesktopLyricsPayload | null;
}

export async function toggleDesktopLyrics(): Promise<boolean> {
  if (!isTauri()) return false;
  return tauriInvoke<boolean>("toggle_desktop_lyrics");
}

export async function getDesktopLyricsState(): Promise<DesktopLyricsState> {
  if (!isTauri()) return { visible: false, locked: false, payload: null };
  return tauriInvoke<DesktopLyricsState>("get_desktop_lyrics_state");
}

export async function setDesktopLyricsLock(locked: boolean): Promise<boolean> {
  if (!isTauri()) return false;
  return tauriInvoke<boolean>("set_desktop_lyrics_lock", { locked });
}

export function pushDesktopLyrics(payload: DesktopLyricsPayload): void {
  if (!isTauri()) return;
  void tauriInvoke<void>("emit_desktop_lyrics", { payload }).catch(() => {});
}

export function sendDesktopLyricsCommand(cmd: string): void {
  if (!isTauri()) return;
  void tauriInvoke<void>("desktop_lyrics_command", { cmd }).catch(() => {});
}

export async function subscribeDesktopLyricsVisible(cb: (visible: boolean) => void): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  const unlisten = await listen<boolean>("desktop-lyrics-visible", (ev) => cb(ev.payload));
  return () => unlisten();
}

export async function subscribeMediaCommands(cb: (cmd: string) => void): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  const unlisten = await listen<string>("media-command", (ev) => cb(ev.payload));
  return () => unlisten();
}

export async function openExternalUrl(url: string): Promise<void> {
  if (isTauri()) {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(url);
  } else {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

export async function pickLocalFolder(): Promise<string | null> {
  if (!isTauri()) return null;
  const { open } = await import("@tauri-apps/plugin-dialog");
  const picked = await open({ directory: true, multiple: false, title: "选择本地音乐文件夹" });
  return typeof picked === "string" ? picked : null;
}

// ==================== 音乐库与音源配置持久化 ====================

export async function readDiskLibrary(): Promise<Record<string, string> | null> {
  if (!isTauri()) return null;
  return tauriInvoke<Record<string, string> | null>("read_library");
}

export async function writeDiskLibrary(payload: Record<string, string>): Promise<boolean> {
  if (!isTauri()) return false;
  return tauriInvoke<boolean>("write_library", { payload });
}

export async function getLibraryStorageInfo(): Promise<LibraryStorageInfo> {
  if (!isTauri()) {
    let bytes = 0;
    let favs = 0;
    let pls = 0;
    let plTracks = 0;
    let hist = 0;
    let rev = 0;
    let updatedAt = 0;
    try {
      for (const k of [
        "flowsound_playlists",
        "flowsound_favorite_songs",
        "flowsound_blacklist",
        "flowsound_blacklist_songs",
        "flowsound_history",
        "flowsound_play_counts",
        "flowsound_library_meta",
      ]) {
        bytes += (localStorage.getItem(k) || "").length * 2;
      }
      favs = JSON.parse(localStorage.getItem("flowsound_favorite_songs") || "[]").length || 0;
      const parsedPls = JSON.parse(localStorage.getItem("flowsound_playlists") || "[]");
      if (Array.isArray(parsedPls)) {
        pls = parsedPls.length;
        plTracks = parsedPls.reduce((acc, p) => acc + (Array.isArray(p?.songs) ? p.songs.length : 0), 0);
      }
      hist = JSON.parse(localStorage.getItem("flowsound_history") || "[]").length || 0;
      const meta = JSON.parse(localStorage.getItem("flowsound_library_meta") || "null");
      if (meta) {
        rev = Number(meta.revision) || 0;
        updatedAt = Number(meta.updatedAt) || 0;
      }
    } catch { /* ignore */ }
    return {
      engine: "localStorage",
      dbPath: "WebView / Browser LocalStorage",
      dbSizeBytes: bytes,
      favoritesCount: favs,
      playlistsCount: pls,
      playlistTracksCount: plTracks,
      historyCount: hist,
      revision: rev,
      updatedAt,
      migratedFrom: null,
    };
  }
  return tauriInvoke<LibraryStorageInfo>("get_library_storage_info");
}

const DEFAULT_SOURCES: SourcesConfig = {
  neteaseCookie: "",
  qqCookie: "",
  customSourceUrl: "",
  localFolders: [],
  downloadDir: "",
  closeAction: "tray",
};

export async function getSourcesConfig(): Promise<SourcesConfig> {
  if (!isTauri()) {
    try {
      const raw = localStorage.getItem("flowsound_web_sources");
      return raw ? { ...DEFAULT_SOURCES, ...JSON.parse(raw) } : DEFAULT_SOURCES;
    } catch {
      return DEFAULT_SOURCES;
    }
  }
  return tauriInvoke<SourcesConfig>("get_sources_config");
}

export async function saveSourcesConfig(cfg: SourcesConfig): Promise<SourcesConfig> {
  if (!isTauri()) {
    try { localStorage.setItem("flowsound_web_sources", JSON.stringify(cfg)); } catch { /* ignore */ }
    return cfg;
  }
  return tauriInvoke<SourcesConfig>("save_sources_config", { cfg });
}

export async function testCustomSource(url: string): Promise<string> {
  if (!isTauri()) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  }
  return tauriInvoke<string>("test_custom_source", { url });
}

// ==================== 本地音乐 ====================

export async function getLocalMusic(): Promise<Song[]> {
  if (!isTauri()) return [];
  return tauriInvoke<Song[]>("get_local_music");
}

export async function scanLocalMusic(): Promise<Song[]> {
  if (!isTauri()) return [];
  return tauriInvoke<Song[]>("scan_local_music");
}

// ==================== 离线下载管理 ====================

export async function getDownloadsSummary(): Promise<DownloadsSummary> {
  if (!isTauri()) return { dir: "", totalBytes: 0, items: [] };
  return tauriInvoke<DownloadsSummary>("get_downloads");
}

export async function downloadSongToDisk(song: Song, quality: AudioQuality): Promise<DownloadedRecord> {
  return tauriInvoke<DownloadedRecord>("download_song_cmd", { song, quality });
}

export async function deleteDownloadedTrack(key: string): Promise<boolean> {
  if (!isTauri()) return false;
  return tauriInvoke<boolean>("delete_downloaded_cmd", { songKey: key });
}

export async function openDownloadsFolder(): Promise<void> {
  if (!isTauri()) return;
  await tauriInvoke<void>("open_downloads_dir");
}

// ==================== 音乐 API（Tauri Rust / 浏览器回退） ====================

const chartCache = new Map<string, { data: Song[]; at: number }>();
const lyricCache = new Map<string, LyricLine[]>();
const resolvedCache = new Map<string, { data: ResolvedAudio; at: number }>();
const inFlightResolve = new Map<string, { fresh: boolean; result: Promise<ResolvedAudio | null> }>();
const RESOLVED_TTL_MS = 5 * 60 * 1000;

function resolveKey(song: Song, quality: AudioQuality, targetPlatform?: MusicPlatform): string {
  return `${song.platform || "netease"}:${song.platformId || song.id}:${quality}:${targetPlatform || "auto"}`;
}

export function getCachedResolvedAudio(
  song: Song,
  quality: AudioQuality,
  targetPlatform?: MusicPlatform
): ResolvedAudio | null {
  const hit = resolvedCache.get(resolveKey(song, quality, targetPlatform));
  if (hit && Date.now() - hit.at < RESOLVED_TTL_MS) return hit.data;
  return null;
}

export function invalidateResolvedAudio(song: Song) {
  const prefix = `${song.platform || "netease"}:${song.platformId || song.id}:`;
  for (const k of inFlightResolve.keys()) {
    if (k.startsWith(prefix)) inFlightResolve.delete(k);
  }
  for (const k of resolvedCache.keys()) {
    if (k.startsWith(prefix)) resolvedCache.delete(k);
  }
}

export async function suggestMusic(keywords: string): Promise<SuggestResult> {
  const q = keywords.trim();
  if (!q) return { artists: [], songs: [] };
  if (isTauri()) {
    return tauriInvoke<SuggestResult>("music_suggest", { keywords: q });
  }
  const res = await fetch(`/api/music?fn=suggest&keywords=${encodeURIComponent(q)}`);
  if (!res.ok) return { artists: [], songs: [] };
  return res.json();
}

export async function searchPlatform(
  platform: MusicPlatform,
  keywords: string,
  page = 1,
  limit = 25
): Promise<SearchResult> {
  if (isTauri()) {
    return tauriInvoke<SearchResult>("music_search", { platform, keywords, page, limit });
  }
  const offset = (page - 1) * limit;
  const res = await fetch(
    `/api/music?fn=search&platform=${platform}&keywords=${encodeURIComponent(keywords)}&limit=${limit}&offset=${offset}`
  );
  if (!res.ok) throw new Error(`Search HTTP ${res.status}`);
  return res.json();
}

export function getCachedPlaylistSongs(id: string): Song[] | undefined {
  const cached = chartCache.get(id);
  if (cached && Date.now() - cached.at < 10 * 60 * 1000) return cached.data;
  return undefined;
}

export async function fetchPlaylistSongs(id: string, force = false): Promise<Song[]> {
  const cached = chartCache.get(id);
  if (!force && cached && Date.now() - cached.at < 10 * 60 * 1000) {
    return cached.data;
  }
  let tracks: Song[] = [];
  if (isTauri()) {
    tracks = await tauriInvoke<Song[]>("music_playlist", { id });
  } else {
    const res = await fetch(`/api/music?fn=playlist/detail&id=${encodeURIComponent(id)}`);
    if (!res.ok) throw new Error(`Playlist HTTP ${res.status}`);
    const data = await res.json();
    tracks = data?.playlist?.tracks ?? data?.tracks ?? [];
  }
  if (tracks.length > 0) {
    chartCache.set(id, { data: tracks, at: Date.now() });
  }
  return tracks;
}

export interface LyricCandidate {
  id: string;
  accesskey: string;
  song: string;
  singer: string;
  duration: number;
  score: number;
  krctype: number;
  adjust: number;
}

export async function searchLyricCandidates(
  keyword: string,
  durationMs = 0
): Promise<LyricCandidate[]> {
  const kw = keyword.trim();
  if (!kw) return [];
  const dur = Number.isFinite(durationMs) && durationMs > 0 ? Math.round(durationMs) : 0;
  if (isTauri()) {
    return tauriInvoke<LyricCandidate[]>("music_lyric_candidates", {
      keyword: kw,
      duration: dur > 0 ? dur : null,
    }).catch(() => []);
  }
  const params = new URLSearchParams({
    fn: "lyric/candidates",
    keyword: kw,
    ...(dur > 0 ? { duration: String(dur) } : {}),
  });
  const res = await fetch(`/api/music?${params.toString()}`).catch(() => null);
  if (!res || !res.ok) return [];
  const data = await res.json().catch(() => []);
  return Array.isArray(data) ? data : [];
}

export async function fetchLyricByCandidate(cand: LyricCandidate): Promise<LyricLine[]> {
  if (!cand?.id || !cand?.accesskey) return [];
  if (isTauri()) {
    return tauriInvoke<LyricLine[]>("music_lyric_by_candidate", {
      id: cand.id,
      accesskey: cand.accesskey,
      adjust: Number.isFinite(cand.adjust) ? cand.adjust : 0,
    }).catch(() => []);
  }
  const params = new URLSearchParams({
    fn: "lyric/by-candidate",
    id: cand.id,
    accesskey: cand.accesskey,
    adjust: String(Number.isFinite(cand.adjust) ? cand.adjust : 0),
  });
  const res = await fetch(`/api/music?${params.toString()}`).catch(() => null);
  if (!res || !res.ok) return [];
  const data = await res.json().catch(() => []);
  return Array.isArray(data) ? data : [];
}

export async function fetchLyrics(
  song: Song,
  opts?: { durationMs?: number; bypassCache?: boolean }
): Promise<LyricLine[]> {
  const platform = song.platform || "netease";
  if (platform === "custom") return [];
  if (platform === "local" && !isTauri()) return [];
  if (platform === "bilibili" && !song.name?.trim()) return [];
  const id = song.platformId || String(song.id);
  const name = song.name?.trim() || "";
  const artist = (song.artists || []).map((a) => a.name).filter(Boolean).join(" / ");
  const rawDur = opts?.durationMs && opts.durationMs > 0 ? opts.durationMs : song.duration;
  const duration = Number.isFinite(rawDur) && rawDur > 0 ? Math.round(rawDur) : 0;
  const key = `${platform}:${id}:${Math.round(duration / 1000)}`;
  if (!opts?.bypassCache) {
    const cached = lyricCache.get(key);
    if (cached) return cached;
  }

  let lines: LyricLine[] = [];
  if (isTauri()) {
    lines = await tauriInvoke<LyricLine[]>("music_lyric", {
      platform,
      id,
      name: name || null,
      artist: artist || null,
      duration: duration > 0 ? duration : null,
    }).catch(() => []);
  } else {
    const params = new URLSearchParams({
      fn: "lyric",
      platform,
      id,
      ...(name ? { name } : {}),
      ...(artist ? { artist } : {}),
      ...(duration > 0 ? { duration: String(duration) } : {}),
    });
    const res = await fetch(`/api/music?${params.toString()}`);
    if (res.ok) lines = await res.json().catch(() => []);
  }
  if (lines.length > 0) {
    if (lyricCache.size > 120) lyricCache.clear();
    lyricCache.set(key, lines);
  }
  return lines;
}

export async function resolveSongAudio(
  song: Song,
  quality: AudioQuality,
  targetPlatform?: MusicPlatform,
  opts?: { bypassCache?: boolean }
): Promise<ResolvedAudio | null> {
  const key = resolveKey(song, quality, targetPlatform);
  if (!opts?.bypassCache && song.platform !== "local") {
    const cached = getCachedResolvedAudio(song, quality, targetPlatform);
    if (cached) return cached;
  }
  const existing = inFlightResolve.get(key);
  const fresh = !!opts?.bypassCache;
  if (existing && (!fresh || existing.fresh)) return existing.result;
  if (fresh) resolvedCache.delete(key);

  const task = (async (): Promise<ResolvedAudio | null> => {
    let resolved: ResolvedAudio | null = null;
    if (isTauri()) {
      resolved = await tauriInvoke<ResolvedAudio | null>("music_resolve_audio", {
        song,
        quality,
        targetPlatform: targetPlatform ?? null,
        bypassCache: fresh,
      });
    } else {
      // 浏览器/Playwright 兼容路径：携带歌名/歌手/时长以便服务端跨平台与 B站公共音频兜底
      const platform = song.platform || "netease";
      const id = song.platformId || String(song.id);
      const artist = (song.artists || []).map((a) => a.name).filter(Boolean).join(" / ");
      const params = new URLSearchParams({
        fn: "song/url",
        ...(targetPlatform ? { target: targetPlatform } : {}),
        ...(fresh ? { fresh: "1" } : {}),
        platform,
        id,
        br: AUDIO_QUALITY[quality]?.bitrate ?? "320000",
        ...(song.name ? { name: song.name } : {}),
        ...(artist ? { artist } : {}),
        ...(song.duration ? { duration: String(song.duration) } : {}),
      });
      const res = await fetch(`/api/music?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        const url = data?.data?.[0]?.url || data?.url || "";
        const source = (data?.source || platform) as MusicPlatform;
        if (url && (!targetPlatform || source === targetPlatform)) {
          const matched = data?.matched ?? song;
          resolved = { url, rawUrl: url, matched: { ...matched, platform: source }, source };
        }
      }
    }
    return resolved;
  })().then((resolved) => {
    // A late prefetch must not populate or delete the newer refresh.
    if (resolved && song.platform !== "local" && inFlightResolve.get(key)?.result === task) {
      const oldest = resolvedCache.keys().next().value;
      if (resolvedCache.size >= 100 && oldest !== undefined) resolvedCache.delete(oldest);
      resolvedCache.set(key, { data: resolved, at: Date.now() });
    }
    return resolved;
  }).finally(() => {
    if (inFlightResolve.get(key)?.result === task) inFlightResolve.delete(key);
  });

  inFlightResolve.set(key, { fresh, result: task });
  return task;
}

/** 静默预解析队列中即将播放的歌曲与歌词，点击下一首时直接命中缓存 <100ms 瞬切 */
export function prefetchSongAudio(song: Song, quality: AudioQuality): void {
  if (!song || song.platform === "local" || song.fee === 1) return;
  if (getCachedResolvedAudio(song, quality)) return;
  void resolveSongAudio(song, quality).catch(() => null);
  void fetchLyrics(song).catch(() => []);
}

export function parseNeteasePlaylistId(raw: string): string | null {
  const s = raw.trim();
  if (/^\d{4,16}$/.test(s)) return s;
  const m = s.match(/[?&]id=(\d{4,16})/) ?? s.match(/playlist\/(\d{4,16})/);
  return m ? m[1] : null;
}

export async function fetchPlaylistWithMeta(rawInput: string): Promise<{ name: string; tracks: Song[] }> {
  const id = parseNeteasePlaylistId(rawInput);
  if (!id) throw new Error("请输入有效的网易云歌单链接或数字 ID");
  if (isTauri()) {
    return tauriInvoke<{ name: string; tracks: Song[] }>("music_playlist_meta", { id });
  }
  const res = await fetch(`/api/music?fn=playlist/detail&id=${encodeURIComponent(id)}`);
  if (!res.ok) throw new Error(`Playlist HTTP ${res.status}`);
  const data = await res.json();
  return {
    name: data?.playlist?.name || `导入歌单 ${id}`,
    tracks: data?.playlist?.tracks ?? data?.tracks ?? [],
  };
}

export async function fetchSongComments(song: Song): Promise<{ hotComments: unknown[]; comments: unknown[] }> {
  if (song.platform && song.platform !== "netease") {
    return { hotComments: [], comments: [] };
  }
  const id = song.platformId || String(song.id);
  if (isTauri()) {
    const data = await tauriInvoke<{ hotComments?: unknown[]; comments?: unknown[] }>("music_comments", { id });
    return { hotComments: data?.hotComments ?? [], comments: data?.comments ?? [] };
  }
  const res = await fetch(`/api/music/comments?id=${encodeURIComponent(id)}`);
  if (!res.ok) return { hotComments: [], comments: [] };
  const data = await res.json();
  return { hotComments: data?.hotComments ?? [], comments: data?.comments ?? [] };
}

export function reportPlaybackOutcome(platform: MusicPlatform | undefined, ok: boolean, latencyMs?: number): void {
  if (!isTauri() || !platform || platform === "local") return;
  const rounded = typeof latencyMs === "number" && Number.isFinite(latencyMs) ? Math.max(0, Math.round(latencyMs)) : null;
  void tauriInvoke<void>("report_playback_outcome", { platform, ok, latencyMs: rounded }).catch(() => {});
}

export async function getSourceHealth(): Promise<PlatformHealthSnapshot[]> {
  if (!isTauri()) return [];
  return tauriInvoke<PlatformHealthSnapshot[]>("get_source_health").catch(() => []);
}

export async function resetSourceHealth(): Promise<PlatformHealthSnapshot[]> {
  if (!isTauri()) return [];
  return tauriInvoke<PlatformHealthSnapshot[]>("reset_source_health").catch(() => []);
}

const artistCache = new Map<string, { data: ArtistDetail; at: number }>();
const albumCache = new Map<string, { data: AlbumDetail; at: number }>();
const topPlaylistsCache = new Map<string, { data: { playlists: CloudPlaylistSummary[]; hasMore: boolean }; at: number }>();
const cloudPlaylistCache = new Map<string, { data: CloudPlaylistDetail; at: number }>();

export async function fetchArtistDetail(target: ArtistTarget): Promise<ArtistDetail> {
  const cleanId = target.id && target.id > 0 ? Math.floor(target.id) : 0;
  const cleanName = (target.name || "").trim();
  const cacheKey = `${cleanId}:${cleanName.toLowerCase()}`;
  const hit = artistCache.get(cacheKey);
  if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.data;

  let detail: ArtistDetail;
  if (isTauri()) {
    detail = await tauriInvoke<ArtistDetail>("music_artist_detail", {
      id: cleanId > 0 ? String(cleanId) : null,
      name: cleanName || null,
    });
  } else {
    const params = new URLSearchParams({
      fn: "artist/detail",
      ...(cleanId > 0 ? { id: String(cleanId) } : {}),
      ...(cleanName ? { name: cleanName } : {}),
    });
    const res = await fetch(`/api/music?${params.toString()}`);
    if (!res.ok) throw new Error(`Artist HTTP ${res.status}`);
    detail = await res.json();
  }
  if (detail && (detail.hotSongs?.length || detail.name)) {
    if (artistCache.size > 40) artistCache.clear();
    artistCache.set(cacheKey, { data: detail, at: Date.now() });
  }
  return detail;
}

export async function fetchAlbumDetail(target: AlbumTarget): Promise<AlbumDetail> {
  const cleanId = target.id && target.id > 0 ? Math.floor(target.id) : 0;
  const cleanName = (target.name || "").trim();
  const cleanArtist = (target.artist || "").trim();
  const cacheKey = `${cleanId}:${cleanName.toLowerCase()}:${cleanArtist.toLowerCase()}`;
  const hit = albumCache.get(cacheKey);
  if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.data;

  let detail: AlbumDetail;
  if (isTauri()) {
    detail = await tauriInvoke<AlbumDetail>("music_album_detail", {
      id: cleanId > 0 ? String(cleanId) : null,
      name: cleanName || null,
      artist: cleanArtist || null,
    });
  } else {
    const params = new URLSearchParams({
      fn: "album/detail",
      ...(cleanId > 0 ? { id: String(cleanId) } : {}),
      ...(cleanName ? { name: cleanName } : {}),
      ...(cleanArtist ? { artist: cleanArtist } : {}),
    });
    const res = await fetch(`/api/music?${params.toString()}`);
    if (!res.ok) throw new Error(`Album HTTP ${res.status}`);
    detail = await res.json();
  }
  if (detail && (detail.songs?.length || detail.name)) {
    if (albumCache.size > 40) albumCache.clear();
    albumCache.set(cacheKey, { data: detail, at: Date.now() });
  }
  return detail;
}

export async function fetchTopPlaylists(
  cat = "全部",
  page = 1,
  limit = 24
): Promise<{ playlists: CloudPlaylistSummary[]; hasMore: boolean }> {
  const cleanCat = cat.trim() || "全部";
  const cacheKey = `${cleanCat}:${page}:${limit}`;
  const hit = topPlaylistsCache.get(cacheKey);
  if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.data;

  let data: { playlists: CloudPlaylistSummary[]; hasMore: boolean };
  if (isTauri()) {
    data = await tauriInvoke<{ playlists: CloudPlaylistSummary[]; hasMore: boolean }>("music_top_playlists", {
      cat: cleanCat,
      page,
      limit,
    });
  } else {
    const offset = Math.max(0, (page - 1) * limit);
    const res = await fetch(
      `/api/music?fn=top/playlist&cat=${encodeURIComponent(cleanCat)}&offset=${offset}&limit=${limit}`
    );
    if (!res.ok) throw new Error(`Top playlists HTTP ${res.status}`);
    data = await res.json();
  }
  if (data?.playlists?.length) {
    if (topPlaylistsCache.size > 30) topPlaylistsCache.clear();
    topPlaylistsCache.set(cacheKey, { data, at: Date.now() });
  }
  return data;
}

export async function fetchCloudPlaylistDetail(id: string, force = false): Promise<CloudPlaylistDetail> {
  const cleanId = parseNeteasePlaylistId(id) || id.trim();
  const hit = cloudPlaylistCache.get(cleanId);
  if (!force && hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.data;

  let detail: CloudPlaylistDetail;
  if (isTauri()) {
    detail = await tauriInvoke<CloudPlaylistDetail>("music_playlist_full", { id: cleanId });
  } else {
    const res = await fetch(`/api/music?fn=playlist/full&id=${encodeURIComponent(cleanId)}`);
    if (!res.ok) throw new Error(`Playlist detail HTTP ${res.status}`);
    detail = await res.json();
  }
  if (detail?.tracks?.length) {
    if (cloudPlaylistCache.size > 30) cloudPlaylistCache.clear();
    cloudPlaylistCache.set(cleanId, { data: detail, at: Date.now() });
  }
  return detail;
}

export function clearMemoryCaches() {
  chartCache.clear();
  lyricCache.clear();
  resolvedCache.clear();
  artistCache.clear();
  albumCache.clear();
  topPlaylistsCache.clear();
  cloudPlaylistCache.clear();
}
