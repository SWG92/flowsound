export const DEFAULT_PLAYLIST_IDS = {
  hot: "3778678",
  rising: "19723756",
  new: "3779629",
  douyin: "2250011882",
} as const;

export const RECOMMEND_PLAYLISTS = [
  "3778678",    // 热歌榜
  "19723756",   // 飙升榜
  "3779629",    // 新歌榜
  "2884035",    // 原创榜
  "2809513713", // 欧美热歌榜
  "2250011882", // 抖音排行榜
] as const;

export const AUDIO_QUALITY = {
  smooth: { label: "流畅", short: "96K", bitrate: "96000" },
  standard: { label: "标准", short: "128K", bitrate: "128000" },
  high: { label: "高品质", short: "320K", bitrate: "320000" },
  lossless: { label: "无损", short: "FLAC", bitrate: "999000" },
} as const;

export type AudioQuality = keyof typeof AUDIO_QUALITY;

export const PERFORMANCE_KEY = "flowsound_performance";

export const STORAGE_KEYS = {
  favorites: "flowsound_favorite_songs",
  history: "flowsound_history",
  volume: "flowsound_volume",
  playMode: "flowsound_play_mode",
  speed: "flowsound_speed",
  theme: "flowsound_theme",
  accent: "flowsound_accent",
  audioQuality: "flowsound_audio_quality",
  searchHistory: "flowsound_search_history",
  eqSettings: "flowsound_eq_settings",
  dailyRecommend: "flowsound_daily_recommend",
  playlists: "flowsound_playlists",
  playCounts: "flowsound_play_counts",
  lyricTrans: "flowsound_lyric_trans",
  lyricOffsets: "flowsound_lyric_offsets",
  crossfadeSec: "flowsound_crossfade_sec",
  softFade: "flowsound_soft_fade",
  blacklist: "flowsound_blacklist",
  blacklistSongs: "flowsound_blacklist_songs",
} as const;

export const TOAST_DURATION = 2600;
export const MAX_HISTORY = 100;
export const MAX_SEARCH_HISTORY = 20;

export const APP_INFO = {
  name: "FlowSound",
  version: "2.15.0",
  tech: "Tauri v2 (Rust) + Vite + React 19",
} as const;
