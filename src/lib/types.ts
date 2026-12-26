import type { AudioQuality } from "./constants";

export type MusicPlatform = "netease" | "qq" | "kugou" | "kuwo" | "migu" | "bilibili" | "local" | "custom";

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

export interface ArtistTarget {
  id?: number;
  name: string;
  picUrl?: string;
}

export interface AlbumTarget {
  id?: number;
  name: string;
  artist?: string;
  picUrl?: string;
}

export interface CloudPlaylistSummary {
  id: string;
  name: string;
  coverUrl: string;
  playCount: number;
  trackCount: number;
  creator: string;
  description: string;
  tags: string[];
}

export interface CloudPlaylistDetail extends CloudPlaylistSummary {
  tracks: Song[];
}

export interface ArtistAlbumSummary {
  id: number;
  name: string;
  picUrl: string;
  publishTime?: number;
  size?: number;
  subType?: string;
}

export interface ArtistDetail {
  id: number;
  name: string;
  alias: string[];
  picUrl: string;
  briefDesc: string;
  musicSize: number;
  albumSize: number;
  hotSongs: Song[];
  albums: ArtistAlbumSummary[];
}

export interface AlbumDetail {
  id: number;
  name: string;
  picUrl: string;
  artistId: number;
  artistName: string;
  publishTime: number;
  company: string;
  subType: string;
  description: string;
  songs: Song[];
}

export interface LibraryStorageInfo {
  engine: "sqlite" | "localStorage";
  dbPath: string;
  dbSizeBytes: number;
  favoritesCount: number;
  playlistsCount: number;
  playlistTracksCount: number;
  historyCount: number;
  revision: number;
  updatedAt: number;
  migratedFrom?: string | null;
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
  | "artist"
  | "album"
  | "cloud-playlist"
  | "blacklist"
  | "settings";
