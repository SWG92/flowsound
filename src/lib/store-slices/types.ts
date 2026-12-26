import type { StateCreator } from "zustand";
import type {
  AccentPreset,
  AlbumTarget,
  AppRoute,
  ArtistTarget,
  CloudPlaylistSummary,
  DownloadedRecord,
  LyricLine,
  MusicPlatform,
  PlayMode,
  Song,
  SourcesConfig,
} from "../types";
import type { AudioQuality } from "../constants";
import type { BlacklistEntry, PlayCounts } from "../song-list";
import type { Playlist } from "../playlists";

export interface NavEntry {
  route: AppRoute;
  playlistId?: string | null;
  query?: string;
  artist?: ArtistTarget | null;
  album?: AlbumTarget | null;
  cloudPlaylist?: CloudPlaylistSummary | null;
}

export interface NavigateOptions {
  playlistId?: string | null;
  query?: string;
  artist?: ArtistTarget | null;
  album?: AlbumTarget | null;
  cloudPlaylist?: CloudPlaylistSummary | null;
}

/** 路由导航（零延迟客户端切换） */
export interface NavigationSlice {
  route: AppRoute;
  activePlaylistId: string | null;
  searchQuery: string;
  activeArtist: ArtistTarget | null;
  activeAlbum: AlbumTarget | null;
  activeCloudPlaylist: CloudPlaylistSummary | null;
  navStack: NavEntry[];
  navPos: number;
  navigate: (route: AppRoute, opts?: NavigateOptions) => void;
  goBack: () => void;
  goForward: () => void;
}

/** 当前播放、队列与歌词 */
export interface PlaybackSlice {
  currentSong: Song | null;
  audioSource: Song | null;
  switchingSource: MusicPlatform | null;
  isPlaying: boolean;
  isLoading: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  playMode: PlayMode;
  speed: number;
  audioQuality: AudioQuality;
  /** 曲间平滑交叉淡入淡出秒数（0 表示无缝瞬切，1~8 秒为等功率交叉混音） */
  crossfadeSec: number;
  /** 暂停/恢复柔和防炸耳微渐变开关 */
  softFade: boolean;
  trialClip: boolean;
  replayNonce: number;
  sleepAtEndOfTrack: boolean;

  queue: Song[];
  queueIndex: number;
  sourceList: Song[];
  sourceIndex: number;

  lyrics: LyricLine[];
  lyricsLoading: boolean;
  currentLyricIndex: number;
  lyricTrans: boolean;
  /** 当前播放曲目的歌词时间校准值（秒，正值=提前，负值=延后） */
  lyricOffset: number;
  /** 按 songKey 持久化的单曲歌词偏移记忆表 */
  lyricOffsets: Record<string, number>;

  deadKeys: string[];

  playSong: (
    song: Song,
    queue?: Song[],
    sourceList?: Song[],
    opts?: { freshUrl?: boolean; startAt?: number; alternatives?: Song[]; skipDeadCheck?: boolean }
  ) => Promise<void>;
  switchSource: (target: MusicPlatform | null) => Promise<void>;
  togglePlay: () => void;
  setPlaying: (playing: boolean) => void;
  setCurrentTime: (t: number) => void;
  setDuration: (d: number) => void;
  setVolume: (v: number) => void;
  toggleMute: () => void;
  setPlayMode: (m: PlayMode) => void;
  setSpeed: (s: number) => void;
  setAudioQuality: (q: AudioQuality) => void;
  setCrossfadeSec: (sec: number) => void;
  setSoftFade: (enabled: boolean) => void;
  setTrialClip: (v: boolean) => void;
  setSleepAtEndOfTrack: (v: boolean) => void;
  nextSong: (fromEnd?: boolean) => void;
  prevSong: () => void;
  reorderQueue: (from: number, to: number) => void;
  shuffleQueue: () => void;
  removeFromQueue: (index: number) => void;
  clearQueue: () => void;
  appendQueue: (songs: Song[]) => number;
  playNext: (song: Song) => void;
  setLyrics: (lines: LyricLine[]) => void;
  setCurrentLyricIndex: (idx: number) => void;
  setLyricTrans: (v: boolean) => void;
  setLyricOffset: (offsetSec: number) => void;
  adjustLyricOffset: (deltaSec: number) => void;
  resetLyricOffset: () => void;
}

/** 收藏、黑名单、历史与歌单 */
export interface LibrarySlice {
  favorites: number[];
  favoriteKeys: string[];
  favoriteSongs: Song[];
  blacklist: BlacklistEntry[];
  blacklistSongs: Song[];
  playHistory: Song[];
  playCounts: PlayCounts;
  playlists: Playlist[];

  toggleFavorite: (song: Song) => void;
  /** 批量收藏 / 取消收藏，只写一次存储；返回实际变更的数量 */
  setFavoriteMany: (songs: Song[], favorite: boolean) => number;
  isFavorite: (song: Song) => boolean;
  addToBlacklist: (song: Song) => void;
  removeFromBlacklist: (song: Song) => void;
  clearBlacklist: () => void;
  addToHistory: (song: Song) => void;
  clearHistory: () => void;
  createPlaylist: (name: string) => Playlist | null;
  deletePlaylist: (id: string) => void;
  renamePlaylist: (id: string, name: string) => boolean;
  addSongsToPlaylist: (id: string, songs: Song[]) => number;
  removeSongFromPlaylist: (id: string, song: Song) => void;
  /** 批量从歌单移除；返回实际移除数量 */
  removeSongsFromPlaylist: (id: string, songs: Song[]) => number;
  reorderPlaylist: (id: string, from: number, to: number) => void;
  refreshLibraryFromStorage: () => void;
}

export interface BatchDownloadProgress {
  total: number;
  done: number;
  failed: number;
}

/** 本地音乐、离线下载与音源配置 */
export interface MediaSlice {
  localSongs: Song[];
  localScanning: boolean;
  downloads: DownloadedRecord[];
  downloadedKeys: string[];
  downloadsDir: string;
  downloadsTotalBytes: number;
  downloadingKeys: string[];
  pendingDownloadSong: Song | null;
  /** 待确认的批量下载列表（≥ 2 首） */
  pendingBatchDownload: Song[] | null;
  batchDownload: BatchDownloadProgress | null;
  sourcesConfig: SourcesConfig;

  initSources: () => Promise<void>;
  updateSourcesConfig: (patch: Partial<SourcesConfig>) => Promise<void>;
  rescanLocalMusic: () => Promise<void>;
  refreshDownloads: () => Promise<void>;
  requestDownload: (song: Song) => void;
  /** 多选批量下载：自动过滤本地 / 已下载 / 下载中曲目后进入确认 */
  requestBatchDownload: (songs: Song[]) => void;
  cancelDownloadConfirm: () => void;
  downloadSong: (song: Song, quality?: AudioQuality) => Promise<void>;
  downloadSongs: (songs: Song[], quality?: AudioQuality) => Promise<void>;
  deleteDownloaded: (songKeyStr: string) => Promise<void>;
}

/** UI 面板与外观 */
export interface UiSlice {
  showQueue: boolean;
  showFullPlayer: boolean;
  theme: "light" | "dark";
  accent: AccentPreset;
  miniMode: boolean;
  setShowQueue: (v: boolean) => void;
  setShowFullPlayer: (v: boolean) => void;
  setTheme: (t: "light" | "dark") => void;
  setAccent: (a: AccentPreset) => void;
  setMiniMode: (v: boolean) => void;
}

export type PlayerState = NavigationSlice & PlaybackSlice & LibrarySlice & MediaSlice & UiSlice;

export type SliceCreator<T> = StateCreator<PlayerState, [], [], T>;
