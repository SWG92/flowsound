import type {
  LyricLine,
  MusicPlatform,
  ResolvedAudio,
  SearchResult,
  Song,
  SourcesConfig,
  SuggestResult,
} from "./types";
import { APP_INFO, type AudioQuality } from "./constants";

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

const DEFAULT_SOURCES: SourcesConfig = {
  neteaseCookie: "",
  qqCookie: "",
  customSourceUrl: "",
  localFolders: [],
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

// ==================== 音乐 API（Tauri Rust / 浏览器回退） ====================

const chartCache = new Map<string, { data: Song[]; at: number }>();
const lyricCache = new Map<string, LyricLine[]>();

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

export async function fetchLyrics(song: Song): Promise<LyricLine[]> {
  const platform = song.platform || "netease";
  if (platform === "custom" || platform === "bilibili") return [];
  if (platform === "local" && !isTauri()) return [];
  const id = song.platformId || String(song.id);
  const key = `${platform}:${id}`;
  const cached = lyricCache.get(key);
  if (cached) return cached;

  let lines: LyricLine[] = [];
  if (isTauri()) {
    lines = await tauriInvoke<LyricLine[]>("music_lyric", { platform, id }).catch(() => []);
  } else {
    const res = await fetch(`/api/music?fn=lyric&platform=${platform}&id=${encodeURIComponent(id)}`);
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
  targetPlatform?: MusicPlatform
): Promise<ResolvedAudio | null> {
  if (isTauri()) {
    return tauriInvoke<ResolvedAudio | null>("music_resolve_audio", {
      song,
      quality,
      targetPlatform: targetPlatform ?? null,
    });
  }
  // 浏览器/Playwright 兼容路径
  const platform = targetPlatform || song.platform || "netease";
  const id = song.platformId || String(song.id);
  const res = await fetch(
    `/api/music?fn=song/url&platform=${platform}&id=${encodeURIComponent(id)}&br=320000`
  );
  if (!res.ok) return null;
  const data = await res.json();
  const url = data?.data?.[0]?.url || data?.url || "";
  if (!url) return null;
  return { url, rawUrl: url, matched: song, source: platform };
}

export async function fetchSongComments(song: Song): Promise<{ hotComments: unknown[]; comments: unknown[] }> {
  const id = String(song.id);
  if (isTauri()) {
    const data = await tauriInvoke<{ hotComments?: unknown[]; comments?: unknown[] }>("music_comments", { id });
    return { hotComments: data?.hotComments ?? [], comments: data?.comments ?? [] };
  }
  const res = await fetch(`/api/music/comments?id=${encodeURIComponent(id)}`);
  if (!res.ok) return { hotComments: [], comments: [] };
  const data = await res.json();
  return { hotComments: data?.hotComments ?? [], comments: data?.comments ?? [] };
}

export function clearMemoryCaches() {
  chartCache.clear();
  lyricCache.clear();
}
