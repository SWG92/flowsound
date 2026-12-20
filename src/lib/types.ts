import type { AudioQuality } from "./constants";

export type MusicPlatform = "netease" | "qq" | "kugou" | "bilibili" | "local" | "custom";

export interface Artist {
  id: number;
  name: string;
  picUrl?: string;
}

export interface Album {
  id: number;
  name: string;
  picUrl: string;
}

export interface Song {
  id: number;
  name: string;
  artists: Artist[];
  album: Album;
  duration: number; // 毫秒
  fee?: number;
  url?: string;
  platform?: MusicPlatform;
  platformId?: string;
  qualities?: AudioQuality[];
  mvId?: number;
  localPath?: string;
  format?: string;
}

export interface LyricLine {
  time: number;
  endTime?: number;
  text: string;
  transText?: string;
  syllables?: { time: number; duration?: number; text: string }[];
}

export interface SearchResult {
  songs: Song[];
  total: number;
  hasMore: boolean;
  failedPlatforms?: MusicPlatform[];
  limited?: boolean;
  exhaustedPlatforms?: MusicPlatform[];
}

export interface ResolvedAudio {
  url: string;
  rawUrl: string;
  matched: Song;
  source: MusicPlatform;
}

export interface PlatformHealthSnapshot {
  platform: MusicPlatform;
  score: number;
  resolveOk: number;
  resolveFail: number;
  playOk: number;
  playFail: number;
  avgLatencyMs: number;
  consecutiveFailures: number;
  circuitOpen: boolean;
  circuitRemainingSecs: number;
}

export interface SourcesConfig {
  neteaseCookie: string;
  qqCookie: string;
  customSourceUrl: string;
  localFolders: string[];
  downloadDir?: string;
  closeAction: "tray" | "exit";
}

export interface DownloadedRecord {
  songKey: string;
  dlId: string;
  filePath: string;
  lrcPath?: string;
  coverPath?: string;
  format: string;
  sizeBytes: number;
  downloadedAt: number;
  song: Song;
}

export interface DownloadsSummary {
  dir: string;
  totalBytes: number;
  items: DownloadedRecord[];
}

export interface SuggestResult {
  artists: { id: number; name: string }[];
  songs: { name: string; artist: string }[];
}

export type PlayMode = "list" | "single" | "shuffle";
export type AccentPreset = "rose" | "blue" | "amber" | "violet";
export type AppRoute =
  | "discover"
  | "search"
  | "local"
  | "daily"
  | "roaming"
  | "favorites"
  | "history"
  | "playlist"
  | "blacklist"
  | "settings";
