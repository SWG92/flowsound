import { create } from "zustand";
import type {
  AccentPreset,
  AppRoute,
  DownloadedRecord,
  LyricLine,
  MusicPlatform,
  PlayMode,
  Song,
  SourcesConfig,
} from "./types";
import { STORAGE_KEYS, MAX_HISTORY, AUDIO_QUALITY, type AudioQuality } from "./constants";
import { useToastStore } from "./toast-store";
import { PLATFORMS } from "./platforms/types";
import { LYRIC_LEAD_SEC, lyricIndex } from "./lyric-time";
import { playbackStep, resetShuffle, scheduleNext } from "./playback-order";
import {
  getPlayCount,
  isBlocked,
  playableSongs,
  readBlacklist,
  songKey,
  type BlacklistEntry,
  type PlayCounts,
} from "./song-list";
import {
  deleteDownloadedTrack,
  downloadSongToDisk,
  fetchLyrics,
  getCachedResolvedAudio,
  getDownloadsSummary,
  getLocalMusic,
  getSourcesConfig,
  invalidateResolvedAudio,
  isTauri,
  prefetchSongAudio,
  resolveSongAudio,
  saveSourcesConfig,
  scanLocalMusic,
  setTrayState,
} from "./backend";
import { scheduleDesktopLibrarySave } from "./desktop-library";
import { loadPlaylists, writePlaylists, type Playlist } from "./playlists";

// 10 分钟死链熔断缓存：已知无法播放的歌曲不反复卡顿重试，毫秒跳过
const DEAD_TTL_MS = 10 * 60 * 1000;
const deadTracks = new Map<string, number>();

export function markTrackUnplayable(song: Song) {
  const key = songKey(song);
  deadTracks.set(key, Date.now());
  invalidateResolvedAudio(song);
  usePlayerStore.setState((s) => {
    const deadKeys = s.deadKeys.includes(key) ? s.deadKeys : [...s.deadKeys, key];
    // 同时从当前队列中即时剔除死链（保留正在播放的曲目索引一致），避免切歌再踩到
    const isCur = s.currentSong && songKey(s.currentSong) === key;
    if (isCur || !s.queue.some((item) => songKey(item) === key)) {
      return { deadKeys };
    }
    const nextQueue = s.queue.filter((item) => songKey(item) !== key);
    const nextIdx = s.currentSong
      ? nextQueue.findIndex((item) => songKey(item) === songKey(s.currentSong!))
      : s.queueIndex;
    return { deadKeys, queue: nextQueue, queueIndex: nextIdx };
  });
}

export function isTrackDead(song: Song): boolean {
  const ts = deadTracks.get(songKey(song));
  if (!ts) return false;
  if (Date.now() - ts > DEAD_TTL_MS) {
    deadTracks.delete(songKey(song));
    return false;
  }
  return true;
}

export function clearDeadTracks() {
  deadTracks.clear();
  usePlayerStore.setState({ deadKeys: [] });
}

function loadStorage<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

let lastQuotaWarnAt = 0;

function saveStorage(key: string, value: unknown) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    const name = err instanceof DOMException ? err.name : (err as { name?: string } | null)?.name;
    if (name === "QuotaExceededError") {
      const now = Date.now();
      if (now - lastQuotaWarnAt >= 10_000) {
        lastQuotaWarnAt = now;
        useToastStore.getState().showToast(
          "本地存储空间不足，部分记录可能无法保存，建议导出备份或清理历史",
          "warning"
        );
      }
    }
  }
}

function isSong(v: unknown): v is Song {
  const s = v as Partial<Song> | null;
  return !!s && Number.isFinite(s.id) && typeof s.name === "string" &&
    Array.isArray(s.artists) && s.artists.every((a) => typeof a?.name === "string");
}

function validSongs(v: unknown): Song[] {
  return Array.isArray(v) ? v.filter(isSong) : [];
}

function safePlaylists(): Playlist[] {
  try { return loadPlaylists(); } catch { return []; }
}

const initFavorites = validSongs(loadStorage(STORAGE_KEYS.favorites, []));
const initHistory = validSongs(loadStorage(STORAGE_KEYS.history, []));
const initPlayCounts = loadStorage<PlayCounts>(STORAGE_KEYS.playCounts, {}) ?? {};
const initVolume = loadStorage<number>(STORAGE_KEYS.volume, 0.8);
const initPlayMode = loadStorage<PlayMode>(STORAGE_KEYS.playMode, "list");
const initSpeed = loadStorage<number>(STORAGE_KEYS.speed, 1);
const initQuality = loadStorage<AudioQuality>(STORAGE_KEYS.audioQuality, "high");
const initTheme = loadStorage<"light" | "dark">(STORAGE_KEYS.theme, "dark");
const initAccent = loadStorage<AccentPreset>(STORAGE_KEYS.accent, "rose");
const initLyricTrans = loadStorage<boolean>(STORAGE_KEYS.lyricTrans, true);
const initPlaylists = safePlaylists();

const PB_STATIC_KEY = "flowsound_pb_static";
const PB_LIVE_KEY = "flowsound_pb_live";

interface Snapshot {
  currentSong: Song | null;
  queue: Song[];
  queueIndex: number;
  currentTime: number;
  duration: number;
  sourceList: Song[];
  sourceIndex: number;
}

function loadSnapshot(): Snapshot | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(PB_STATIC_KEY);
    if (!raw) return null;
    const snap = JSON.parse(raw) as Partial<Snapshot>;
    const liveRaw = localStorage.getItem(PB_LIVE_KEY);
    if (liveRaw && snap.currentSong) {
      try {
        const live = JSON.parse(liveRaw);
        if (!live.songKey || live.songKey === songKey(snap.currentSong)) {
          snap.currentTime = live.currentTime;
          snap.duration = live.duration;
        }
      } catch { /* ignore */ }
    }
    const currentSong = snap.currentSong;
    if (!isSong(currentSong)) return null;
    const queue = validSongs(snap.queue);
    const queueIndex = queue.findIndex((s) => songKey(s) === songKey(currentSong));
    const sourceList = queue.length > 1 ? [] : validSongs(snap.sourceList);
    const duration = Number.isFinite(snap.duration) && (snap.duration ?? 0) > 0 ? snap.duration! : 0;
    const time = Number.isFinite(snap.currentTime) && (snap.currentTime ?? 0) > 0 ? snap.currentTime! : 0;
    return {
      currentSong: { ...currentSong, url: undefined },
      queue: queueIndex < 0 ? [currentSong] : queue,
      queueIndex: Math.max(0, queueIndex),
      currentTime: duration && time >= duration ? 0 : time,
      duration,
      sourceList,
      sourceIndex: sourceList.findIndex((s) => songKey(s) === songKey(currentSong)),
    };
  } catch {
    return null;
  }
}

const initSnap = loadSnapshot();
let playGeneration = 0;
let prefetchTimer: ReturnType<typeof setTimeout> | null = null;

/** 切歌稳定 450ms 后在后台静默预解析后续 2 首 + 上 1 首，点击下一首直接命中缓存瞬切 */
function schedulePrefetchUpcoming() {
  if (prefetchTimer) clearTimeout(prefetchTimer);
  prefetchTimer = setTimeout(() => {
    prefetchTimer = null;
    const state = usePlayerStore.getState();
    if (!state.currentSong || state.isLoading) return;
    const candidates: Song[] = [];
    const next1 = playbackStep(state, 1, false)?.song;
    if (next1 && !isTrackDead(next1)) candidates.push(next1);

    const list = state.queue.length > 1 ? state.queue : state.sourceList;
    if (list.length > 1) {
      const curIdx = list.findIndex((s) => songKey(s) === songKey(state.currentSong!));
      if (curIdx >= 0) {
        const next2 = list[(curIdx + 2) % list.length];
        const prev1 = list[(curIdx - 1 + list.length) % list.length];
        for (const s of [next2, prev1]) {
          if (
            s &&
            songKey(s) !== songKey(state.currentSong) &&
            !isBlocked(s, state.blacklist) &&
            !isTrackDead(s) &&
            !candidates.some((c) => songKey(c) === songKey(s))
          ) {
            candidates.push(s);
          }
        }
      }
    }

    for (const s of candidates.slice(0, 3)) {
      prefetchSongAudio(s, state.audioQuality);
    }
  }, 450);
}
let lastAudibleVolume = initVolume > 0 ? initVolume : 0.8;
let volumeSaveTimer: ReturnType<typeof setTimeout> | null = null;

interface NavEntry {
  route: AppRoute;
  playlistId?: string | null;
  query?: string;
}

export interface PlayerState {
  // 路由导航（零延迟客户端切换）
  route: AppRoute;
  activePlaylistId: string | null;
  searchQuery: string;
  navStack: NavEntry[];
  navPos: number;
  navigate: (route: AppRoute, opts?: { playlistId?: string | null; query?: string }) => void;
  goBack: () => void;
  goForward: () => void;

  // 当前播放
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
  trialClip: boolean;
  replayNonce: number;
  sleepAtEndOfTrack: boolean;

  // 队列与来源
  queue: Song[];
  queueIndex: number;
  sourceList: Song[];
  sourceIndex: number;

  // 歌词
  lyrics: LyricLine[];
  lyricsLoading: boolean;
  currentLyricIndex: number;
  lyricTrans: boolean;

  // 音乐库
  favorites: number[];
  favoriteKeys: string[];
  favoriteSongs: Song[];
  blacklist: BlacklistEntry[];
  blacklistSongs: Song[];
  playHistory: Song[];
  playCounts: PlayCounts;
  playlists: Playlist[];

  // 本地音乐、离线下载与音源配置
  localSongs: Song[];
  localScanning: boolean;
  downloads: DownloadedRecord[];
  downloadedKeys: string[];
  downloadsDir: string;
  downloadsTotalBytes: number;
  downloadingKeys: string[];
  pendingDownloadSong: Song | null;
  deadKeys: string[];
  sourcesConfig: SourcesConfig;

  // UI 面板与外观
  showQueue: boolean;
  showFullPlayer: boolean;
  theme: "light" | "dark";
  accent: AccentPreset;
  miniMode: boolean;

  // 核心动作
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
  setTrialClip: (v: boolean) => void;
  setSleepAtEndOfTrack: (v: boolean) => void;
  nextSong: (fromEnd?: boolean) => void;
  prevSong: () => void;
  reorderQueue: (from: number, to: number) => void;
  removeFromQueue: (index: number) => void;
  clearQueue: () => void;
  appendQueue: (songs: Song[]) => number;
  playNext: (song: Song) => void;
  setLyrics: (lines: LyricLine[]) => void;
  setCurrentLyricIndex: (idx: number) => void;
  setLyricTrans: (v: boolean) => void;

  // 音乐库动作
  toggleFavorite: (song: Song) => void;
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
  reorderPlaylist: (id: string, from: number, to: number) => void;
  refreshLibraryFromStorage: () => void;

  // 本地音乐、离线下载与音源设置
  initSources: () => Promise<void>;
  updateSourcesConfig: (patch: Partial<SourcesConfig>) => Promise<void>;
  rescanLocalMusic: () => Promise<void>;
  refreshDownloads: () => Promise<void>;
  requestDownload: (song: Song) => void;
  cancelDownloadConfirm: () => void;
  downloadSong: (song: Song, quality?: AudioQuality) => Promise<void>;
  deleteDownloaded: (songKeyStr: string) => Promise<void>;

  // 外观与面板
  setShowQueue: (v: boolean) => void;
  setShowFullPlayer: (v: boolean) => void;
  setTheme: (t: "light" | "dark") => void;
  setAccent: (a: AccentPreset) => void;
  setMiniMode: (v: boolean) => void;
}

const DEFAULT_SOURCES: SourcesConfig = {
  neteaseCookie: "",
  qqCookie: "",
  customSourceUrl: "",
  localFolders: [],
  downloadDir: "",
  closeAction: "tray",
};

function loadBlacklistSongs(): Song[] {
  return validSongs(loadStorage(STORAGE_KEYS.blacklistSongs, []));
}

export const usePlayerStore = create<PlayerState>((set, get) => ({
  route: "discover",
  activePlaylistId: null,
  searchQuery: "",
  navStack: [{ route: "discover" }],
  navPos: 0,

  navigate: (route, opts) => {
    const entry: NavEntry = {
      route,
      playlistId: opts?.playlistId ?? (route === "playlist" ? null : undefined),
      query: opts?.query,
    };
    const { navStack, navPos } = get();
    const cur = navStack[navPos];
    if (cur && cur.route === entry.route && cur.playlistId === entry.playlistId && cur.query === entry.query) {
      return;
    }
    const nextStack = [...navStack.slice(0, navPos + 1), entry].slice(-40);
    set({
      route,
      activePlaylistId: opts?.playlistId !== undefined ? opts.playlistId : route === "playlist" ? null : get().activePlaylistId,
      searchQuery: opts?.query !== undefined ? opts.query : get().searchQuery,
      navStack: nextStack,
      navPos: nextStack.length - 1,
    });
  },

  goBack: () => {
    const { navStack, navPos } = get();
    if (navPos <= 0) return;
    const pos = navPos - 1;
    const entry = navStack[pos];
    set({
      route: entry.route,
      activePlaylistId: entry.playlistId ?? null,
      searchQuery: entry.query ?? get().searchQuery,
      navPos: pos,
    });
  },

  goForward: () => {
    const { navStack, navPos } = get();
    if (navPos >= navStack.length - 1) return;
    const pos = navPos + 1;
    const entry = navStack[pos];
    set({
      route: entry.route,
      activePlaylistId: entry.playlistId ?? null,
      searchQuery: entry.query ?? get().searchQuery,
      navPos: pos,
    });
  },

  currentSong: initSnap?.currentSong ?? null,
  audioSource: null,
  switchingSource: null,
  isPlaying: false,
  isLoading: false,
  currentTime: initSnap?.currentTime ?? 0,
  duration: initSnap?.duration ?? 0,
  volume: Number.isFinite(initVolume) && initVolume >= 0 && initVolume <= 1 ? initVolume : 0.8,
  playMode: ["list", "single", "shuffle"].includes(initPlayMode) ? initPlayMode : "list",
  speed: Number.isFinite(initSpeed) && initSpeed >= 0.5 && initSpeed <= 2 ? initSpeed : 1,
  audioQuality: Object.hasOwn(AUDIO_QUALITY, initQuality) ? initQuality : "high",
  trialClip: false,
  replayNonce: 0,
  sleepAtEndOfTrack: false,

  queue: initSnap?.queue ?? [],
  queueIndex: initSnap?.queueIndex ?? -1,
  sourceList: initSnap?.sourceList ?? [],
  sourceIndex: initSnap?.sourceIndex ?? -1,

  lyrics: [],
  lyricsLoading: false,
  currentLyricIndex: -1,
  lyricTrans: typeof initLyricTrans === "boolean" ? initLyricTrans : true,

  favorites: initFavorites.map((s) => s.id),
  favoriteKeys: initFavorites.map(songKey),
  favoriteSongs: initFavorites,
  blacklist: readBlacklist(),
  blacklistSongs: loadBlacklistSongs(),
  playHistory: initHistory,
  playCounts: initPlayCounts,
  playlists: initPlaylists,

  localSongs: [],
  localScanning: false,
  downloads: [],
  downloadedKeys: [],
  downloadsDir: "",
  downloadsTotalBytes: 0,
  downloadingKeys: [],
  pendingDownloadSong: null,
  deadKeys: [],
  sourcesConfig: DEFAULT_SOURCES,

  showQueue: false,
  showFullPlayer: false,
  theme: initTheme === "light" ? "light" : "dark",
  accent: ["rose", "blue", "amber", "violet"].includes(initAccent) ? initAccent : "rose",
  miniMode: false,

  playSong: async (song, queue, sourceList, opts) => {
    const gen = ++playGeneration;
    const quality = get().audioQuality;
    const fastCached = !opts?.freshUrl && (song.platform === "local" || !!getCachedResolvedAudio(song, quality));
    // 命中预解析缓存或本地文件时 0ms 直接切歌，不闪加载转圈；仅冷查网络超过 120ms 才显示加载态
    let loadSpinnerTimer: ReturnType<typeof setTimeout> | null = null;
    if (fastCached) {
      set({ switchingSource: null });
    } else {
      set({ switchingSource: null });
      loadSpinnerTimer = setTimeout(() => {
        if (gen === playGeneration) set({ isLoading: true });
      }, 120);
    }

    const previousQueue = get().queue;
    const requestedSong = song;
    let newQueue = queue ?? previousQueue;
    let index = newQueue.findIndex((s) => songKey(s) === songKey(song));
    if (index < 0) {
      newQueue = [song];
      index = 0;
    }

    let chosen: Song = song;
    const isOfflineDownloaded = get().downloadedKeys.includes(songKey(song));
    let resolved = (!opts?.skipDeadCheck && !isOfflineDownloaded && isTrackDead(song))
      ? null
      : await resolveSongAudio(song, quality, undefined, { bypassCache: opts?.freshUrl }).catch(() => null);

    if (loadSpinnerTimer) {
      clearTimeout(loadSpinnerTimer);
      loadSpinnerTimer = null;
    }
    if (gen !== playGeneration) return;

    if (!resolved) {
      markTrackUnplayable(song);
      const rawAlts = opts?.alternatives ?? [
        ...newQueue.slice(index + 1),
        ...newQueue.slice(0, index),
      ];
      const eligible = rawAlts
        .filter((c) => c.fee !== 1 && !isBlocked(c, get().blacklist) && !isTrackDead(c))
        .slice(0, 4);
      // 每次并发探测 2 首备选，避免 4 次串行等待
      for (let i = 0; i < eligible.length && !resolved; i += 2) {
        if (gen !== playGeneration) return;
        const batch = eligible.slice(i, i + 2);
        const results = await Promise.all(
          batch.map((c) => resolveSongAudio(c, quality).catch(() => null).then((r) => ({ c, r })))
        );
        if (gen !== playGeneration) return;
        const hit = results.find((x) => x.r);
        if (hit?.r) {
          resolved = hit.r;
          chosen = hit.c;
          if (newQueue.length === 1) newQueue = [chosen];
          for (const miss of results) {
            if (!miss.r) markTrackUnplayable(miss.c);
          }
          break;
        }
        for (const miss of results) markTrackUnplayable(miss.c);
      }
    }

    if (gen !== playGeneration) return;
    if (!resolved) {
      set({ isLoading: false, ...(opts?.freshUrl ? { isPlaying: false } : {}) });
      useToastStore.getState().showToast("暂无可用音源，可在设置中配置自定义音源或 Cookie", "warning");
      return;
    }

    if (newQueue === previousQueue && get().queue !== previousQueue) {
      newQueue = get().queue;
    }
    // 剔除队列中已判定不可播的曲目，保持队列 100% 干净可播
    newQueue = newQueue.filter((s) => songKey(s) === songKey(chosen) || !isTrackDead(s));
    index = newQueue.findIndex((s) => songKey(s) === songKey(chosen));
    if (index < 0) {
      set({ isLoading: false });
      return;
    }

    const startAt = opts?.startAt && songKey(requestedSong) === songKey(chosen) ? opts.startAt : 0;
    const origin = newQueue.length === 1 ? sourceList ?? get().sourceList : [];
    const srcIdx = origin.findIndex((s) => songKey(s) === songKey(chosen));
    const src = srcIdx < 0 ? [] : origin;

    if (sourceList && sourceList !== get().sourceList) resetShuffle();

    const songWithUrl: Song = { ...chosen, url: resolved.url };
    set({
      currentSong: songWithUrl,
      audioSource: resolved.matched,
      isPlaying: true,
      currentTime: startAt,
      duration: Number.isFinite(chosen.duration) ? Math.max(0, chosen.duration / 1000) : 0,
      trialClip: false,
      queue: newQueue,
      queueIndex: index,
      lyricsLoading: chosen.platform !== "bilibili",
      lyrics: [],
      currentLyricIndex: -1,
      isLoading: false,
      sourceList: src,
      sourceIndex: srcIdx,
      replayNonce: get().replayNonce + 1,
    });

    setTrayState(true, chosen.name);
    schedulePrefetchUpcoming();

    // 异步拉取歌词，不阻塞出声（若音频由 B 站或自定义源兜底，优先保留原曲平台的官方同步歌词）
    void (async () => {
      const target =
        resolved.matched.platform &&
        resolved.matched.platform !== "custom" &&
        resolved.matched.platform !== "bilibili"
          ? resolved.matched
          : chosen;
      let lines = await fetchLyrics(target);
      if (!lines.length && songKey(target) !== songKey(chosen)) {
        lines = await fetchLyrics(chosen);
      }
      if (get().currentSong === songWithUrl) {
        get().setLyrics(lines);
      }
    })();

    if (songKey(chosen) !== songKey(requestedSong)) {
      useToastStore.getState().showToast(`已跳过不可用歌曲，正在播放「${chosen.name}」`, "info");
    } else if (resolved.source !== (chosen.platform || "netease")) {
      useToastStore.getState().showToast(`已自动切换至${PLATFORMS[resolved.source]?.name ?? resolved.source}`, "info");
    }

    if (opts?.freshUrl && songKey(chosen) === songKey(requestedSong)) return;

    get().addToHistory(chosen);
    const counts: PlayCounts = { ...get().playCounts };
    const key = songKey(chosen);
    counts[key] = getPlayCount(counts, chosen) + 1;
    if ((!chosen.platform || chosen.platform === "netease") && Object.hasOwn(counts, String(chosen.id))) {
      delete counts[String(chosen.id)];
    }
    const trimmed = Object.fromEntries(
      Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 300)
    );
    saveStorage(STORAGE_KEYS.playCounts, trimmed);
    set({ playCounts: trimmed });
    scheduleDesktopLibrarySave();
  },

  switchSource: async (target) => {
    const { currentSong, isLoading, audioQuality } = get();
    if (!target || !currentSong || isLoading) {
      set({ switchingSource: null });
      return;
    }
    const gen = playGeneration;
    set({ switchingSource: target });
    const resolved = await resolveSongAudio(currentSong, audioQuality, target).catch(() => null);
    if (gen !== playGeneration || get().currentSong !== currentSong) return;
    if (!resolved) {
      set({ switchingSource: null });
      useToastStore.getState().showToast(`${PLATFORMS[target]?.name ?? target} 暂无可用音源`, "warning");
      return;
    }
    const updated: Song = { ...currentSong, url: resolved.url };
    set({
      currentSong: updated,
      audioSource: resolved.matched,
      switchingSource: null,
      trialClip: false,
      replayNonce: get().replayNonce + 1,
    });
    if (
      get().lyrics.length === 0 &&
      resolved.matched.platform &&
      resolved.matched.platform !== "custom" &&
      resolved.matched.platform !== "bilibili"
    ) {
      void fetchLyrics(resolved.matched)
        .then((lines) => {
          if (lines.length && get().currentSong === updated) {
            get().setLyrics(lines);
          }
        })
        .catch(() => {});
    }
    useToastStore.getState().showToast(`已切换至${PLATFORMS[target]?.name ?? target}`, "success");
  },

  togglePlay: () => get().setPlaying(!get().isLoading && !get().isPlaying),
  setPlaying: (playing) => {
    if (playing) {
      if (get().currentSong) {
        set({ isPlaying: true });
        setTrayState(true, get().currentSong?.name ?? "");
      }
    } else {
      if (get().isLoading) playGeneration++;
      set({ isPlaying: false, isLoading: false });
      setTrayState(false, get().currentSong?.name ?? "");
    }
  },
  setCurrentTime: (t) => set((s) => ({
    currentTime: t,
    currentLyricIndex: lyricIndex(s.lyrics, t + LYRIC_LEAD_SEC, s.currentLyricIndex),
  })),
  setDuration: (d) => set({ duration: d }),
  toggleMute: () => get().setVolume(get().volume > 0 ? 0 : lastAudibleVolume),
  setVolume: (v) => {
    if (!Number.isFinite(v)) return;
    const clamped = Math.min(1, Math.max(0, v));
    if (clamped === 0 && get().volume > 0) lastAudibleVolume = get().volume;
    set({ volume: clamped });
    if (volumeSaveTimer) clearTimeout(volumeSaveTimer);
    volumeSaveTimer = setTimeout(() => {
      volumeSaveTimer = null;
      saveStorage(STORAGE_KEYS.volume, clamped);
    }, 400);
  },
  setPlayMode: (m) => {
    if (m !== get().playMode) resetShuffle();
    saveStorage(STORAGE_KEYS.playMode, m);
    set({ playMode: m });
  },
  setSpeed: (s) => {
    saveStorage(STORAGE_KEYS.speed, s);
    set({ speed: s });
  },
  setAudioQuality: (q) => {
    const prev = get().audioQuality;
    saveStorage(STORAGE_KEYS.audioQuality, q);
    set({ audioQuality: q });
    if (prev !== q) {
      clearDeadTracks();
      const { currentSong, isLoading, isPlaying, currentTime, queue, sourceList } = get();
      if (currentSong && currentSong.platform !== "local" && !isLoading) {
        useToastStore.getState().showToast(`音质已切至${AUDIO_QUALITY[q].label}（${AUDIO_QUALITY[q].short}）`, "info");
        if (isPlaying) {
          void get().playSong(currentSong, queue, sourceList, {
            freshUrl: true,
            startAt: currentTime,
            skipDeadCheck: true,
          });
        } else {
          invalidateResolvedAudio(currentSong);
          const cleared: Song = { ...currentSong, url: undefined };
          set({ currentSong: cleared });
        }
      }
    }
  },
  setTrialClip: (v) => set({ trialClip: v }),
  setSleepAtEndOfTrack: (v) => set({ sleepAtEndOfTrack: v }),

  nextSong: (fromEnd = false) => {
    if (fromEnd) set({ isPlaying: false, currentTime: 0 });
    const step = playbackStep(get(), 1, fromEnd);
    if (step) void get().playSong(step.song, step.queue, undefined, { alternatives: step.alternatives });
  },

  prevSong: () => {
    const step = playbackStep(get(), -1, false);
    if (step) void get().playSong(step.song, step.queue, undefined, { alternatives: step.alternatives });
  },

  reorderQueue: (from, to) => {
    const { queue, queueIndex, currentSong } = get();
    if (from < 0 || to < 0 || from >= queue.length || to >= queue.length) return;
    const next = [...queue];
    const [moved] = next.splice(from, 1);
    if (!moved) return;
    next.splice(to, 0, moved);
    const idx = currentSong ? next.findIndex((s) => songKey(s) === songKey(currentSong)) : queueIndex;
    set({ queue: next, queueIndex: idx >= 0 ? idx : queueIndex });
  },

  removeFromQueue: (index) => {
    const { queue, queueIndex, currentSong } = get();
    if (index < 0 || index >= queue.length) return;
    if (currentSong && songKey(queue[index]) === songKey(currentSong)) return;
    const next = queue.filter((_, i) => i !== index);
    const idx = queueIndex > index ? queueIndex - 1 : queueIndex;
    set({ queue: next, queueIndex: idx, sourceList: [], sourceIndex: -1 });
  },

  clearQueue: () => {
    const { currentSong } = get();
    if (get().isLoading) playGeneration++;
    resetShuffle();
    set({
      queue: currentSong ? [currentSong] : [],
      queueIndex: currentSong ? 0 : -1,
      sourceList: [],
      sourceIndex: -1,
      isLoading: false,
    });
  },

  appendQueue: (songs) => {
    const { currentSong, queue, blacklist } = get();
    if (!currentSong) return 0;
    const seen = new Set(queue.map(songKey));
    const added = playableSongs(songs, blacklist).filter((s) => {
      const k = songKey(s);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    if (added.length) set({ queue: [...queue, ...added], sourceList: [], sourceIndex: -1 });
    return added.length;
  },

  playNext: (song) => {
    const { queue, queueIndex, currentSong } = get();
    if (queue.length === 0 || queueIndex < 0 || !currentSong) {
      void get().playSong(song, [song]);
      return;
    }
    if (songKey(currentSong) === songKey(song)) return;
    const filtered = queue.filter((s) => songKey(s) !== songKey(song));
    const curIdx = filtered.findIndex((s) => songKey(s) === songKey(currentSong));
    filtered.splice(curIdx + 1, 0, song);
    if (get().playMode === "shuffle") scheduleNext(filtered, currentSong, song);
    set({ queue: filtered, queueIndex: curIdx, sourceList: [], sourceIndex: -1 });
  },

  setLyrics: (lyrics) => set((s) => ({
    lyrics,
    lyricsLoading: false,
    currentLyricIndex: lyricIndex(lyrics, s.currentTime + LYRIC_LEAD_SEC),
  })),
  setCurrentLyricIndex: (idx) => set({ currentLyricIndex: idx }),
  setLyricTrans: (v) => {
    saveStorage(STORAGE_KEYS.lyricTrans, v);
    set({ lyricTrans: v });
  },

  toggleFavorite: (song) => {
    const key = songKey(song);
    const exists = get().favoriteKeys.includes(key);
    const next = exists
      ? get().favoriteSongs.filter((s) => songKey(s) !== key)
      : [...get().favoriteSongs, (() => { const c = { ...song }; delete c.url; return c; })()];
    saveStorage(STORAGE_KEYS.favorites, next);
    set({
      favoriteSongs: next,
      favorites: next.map((s) => s.id),
      favoriteKeys: next.map(songKey),
    });
    scheduleDesktopLibrarySave();
  },

  isFavorite: (song) => get().favoriteKeys.includes(songKey(song)),

  addToBlacklist: (song) => {
    const key = songKey(song);
    const nextIds = [...new Set([...get().blacklist.filter((id) => id !== song.id), key])];
    const clean = { ...song };
    delete clean.url;
    const nextSongs = get().blacklistSongs.some((s) => songKey(s) === key)
      ? get().blacklistSongs
      : [...get().blacklistSongs, clean];
    saveStorage(STORAGE_KEYS.blacklistSongs, nextSongs);
    saveStorage(STORAGE_KEYS.blacklist, nextIds);
    set({ blacklist: nextIds, blacklistSongs: nextSongs });
    scheduleDesktopLibrarySave();
  },

  removeFromBlacklist: (song) => {
    const key = songKey(song);
    const nextSongs = get().blacklistSongs.filter((s) => songKey(s) !== key);
    const nextIds = get().blacklist.filter((id) => id !== key && id !== song.id);
    saveStorage(STORAGE_KEYS.blacklist, nextIds);
    saveStorage(STORAGE_KEYS.blacklistSongs, nextSongs);
    set({ blacklist: nextIds, blacklistSongs: nextSongs });
    scheduleDesktopLibrarySave();
  },

  clearBlacklist: () => {
    saveStorage(STORAGE_KEYS.blacklist, []);
    saveStorage(STORAGE_KEYS.blacklistSongs, []);
    set({ blacklist: [], blacklistSongs: [] });
    scheduleDesktopLibrarySave();
  },

  addToHistory: (song) => {
    const clean = { ...song };
    delete clean.url;
    const filtered = get().playHistory.filter((s) => songKey(s) !== songKey(song));
    const next = [clean, ...filtered].slice(0, MAX_HISTORY);
    saveStorage(STORAGE_KEYS.history, next);
    set({ playHistory: next });
    scheduleDesktopLibrarySave();
  },

  clearHistory: () => {
    try { localStorage.removeItem(STORAGE_KEYS.history); } catch { /* ignore */ }
    set({ playHistory: [] });
    scheduleDesktopLibrarySave();
  },

  createPlaylist: (rawName) => {
    const name = rawName.trim();
    if (!name) return null;
    if (get().playlists.some((p) => p.name === name)) {
      useToastStore.getState().showToast(`已有名为「${name}」的歌单`, "warning");
      return null;
    }
    const created: Playlist = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name,
      songs: [],
      createdAt: Date.now(),
    };
    const next = [...get().playlists, created];
    writePlaylists(next);
    set({ playlists: next });
    return created;
  },

  deletePlaylist: (id) => {
    const next = get().playlists.filter((p) => p.id !== id);
    writePlaylists(next);
    set((s) => ({
      playlists: next,
      activePlaylistId: s.activePlaylistId === id ? null : s.activePlaylistId,
    }));
  },

  renamePlaylist: (id, rawName) => {
    const name = rawName.trim();
    if (!name) return false;
    if (get().playlists.some((p) => p.id !== id && p.name === name)) return false;
    const next = get().playlists.map((p) => (p.id === id ? { ...p, name } : p));
    writePlaylists(next);
    set({ playlists: next });
    return true;
  },

  addSongsToPlaylist: (id, songs) => {
    let addedCount = 0;
    const next = get().playlists.map((p) => {
      if (p.id !== id) return p;
      const seen = new Set(p.songs.map(songKey));
      const toAdd: Song[] = [];
      for (const s of songs) {
        const k = songKey(s);
        if (seen.has(k)) continue;
        seen.add(k);
        const clean = { ...s };
        delete clean.url;
        toAdd.push(clean);
      }
      addedCount = toAdd.length;
      return toAdd.length ? { ...p, songs: [...p.songs, ...toAdd] } : p;
    });
    if (addedCount > 0) {
      writePlaylists(next);
      set({ playlists: next });
    }
    return addedCount;
  },

  removeSongFromPlaylist: (id, song) => {
    const k = songKey(song);
    const next = get().playlists.map((p) =>
      p.id === id ? { ...p, songs: p.songs.filter((s) => songKey(s) !== k) } : p
    );
    writePlaylists(next);
    set({ playlists: next });
  },

  reorderPlaylist: (id, from, to) => {
    const next = get().playlists.map((p) => {
      if (p.id !== id || from < 0 || to < 0 || from === to || from >= p.songs.length || to >= p.songs.length) return p;
      const songs = [...p.songs];
      const [moved] = songs.splice(from, 1);
      songs.splice(to, 0, moved);
      return { ...p, songs };
    });
    writePlaylists(next);
    set({ playlists: next });
  },

  refreshLibraryFromStorage: () => {
    const favs = validSongs(loadStorage(STORAGE_KEYS.favorites, []));
    const hist = validSongs(loadStorage(STORAGE_KEYS.history, []));
    const counts = loadStorage<PlayCounts>(STORAGE_KEYS.playCounts, {}) ?? {};
    const bl = readBlacklist();
    const blSongs = loadBlacklistSongs();
    const pls = safePlaylists();
    set({
      favoriteSongs: favs,
      favorites: favs.map((s) => s.id),
      favoriteKeys: favs.map(songKey),
      playHistory: hist,
      playCounts: counts,
      blacklist: bl,
      blacklistSongs: blSongs,
      playlists: pls,
    });
  },

  initSources: async () => {
    try {
      const cfg = await getSourcesConfig();
      set({ sourcesConfig: cfg });
      await get().refreshDownloads();
      if (cfg.localFolders.length > 0) {
        const tracks = await getLocalMusic();
        set({ localSongs: tracks });
      }
    } catch { /* ignore */ }
  },

  refreshDownloads: async () => {
    if (!isTauri()) return;
    try {
      const summary = await getDownloadsSummary();
      set({
        downloads: summary.items,
        downloadedKeys: summary.items.map((i) => i.songKey),
        downloadsDir: summary.dir,
        downloadsTotalBytes: summary.totalBytes,
      });
    } catch { /* ignore */ }
  },

  requestDownload: (song) => {
    if (song.platform === "local") {
      useToastStore.getState().showToast("该歌曲已在本地曲库中", "info");
      return;
    }
    const key = songKey(song);
    if (get().downloadedKeys.includes(key)) {
      useToastStore.getState().showToast(`「${song.name}」已下载到本地，断网也能直接播`, "info");
      return;
    }
    if (get().downloadingKeys.includes(key)) return;
    set({ pendingDownloadSong: song });
  },

  cancelDownloadConfirm: () => set({ pendingDownloadSong: null }),

  downloadSong: async (song, qualityOverride) => {
    if (song.platform === "local") {
      useToastStore.getState().showToast("该歌曲已在本地曲库中", "info");
      return;
    }
    const key = songKey(song);
    if (get().downloadedKeys.includes(key)) {
      useToastStore.getState().showToast(`「${song.name}」已下载到本地，断网也能直接播`, "info");
      return;
    }
    if (get().downloadingKeys.includes(key)) return;
    if (get().pendingDownloadSong && songKey(get().pendingDownloadSong!) === key) {
      set({ pendingDownloadSong: null });
    }
    const quality = qualityOverride ?? get().audioQuality;

    // 网页端变体：解析流后触发浏览器下载
    if (!isTauri()) {
      set((s) => ({ downloadingKeys: [...s.downloadingKeys, key] }));
      try {
        const resolved = await resolveSongAudio(song, quality);
        if (!resolved?.url) throw new Error("暂无可下载音源");
        const a = document.createElement("a");
        a.href = resolved.url;
        a.download = `${song.artists.map((ar) => ar.name).join("、")} - ${song.name}.mp3`;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.click();
        useToastStore.getState().showToast(`已开始下载「${song.name}」`, "success");
      } catch (e) {
        useToastStore.getState().showToast(e instanceof Error ? e.message : "下载失败", "error");
      } finally {
        set((s) => ({ downloadingKeys: s.downloadingKeys.filter((k) => k !== key) }));
      }
      return;
    }

    // 桌面端变体：Rust 引擎落盘 + 自动保存 .lrc 歌词与封面，离线自动优先秒播
    set((s) => ({ downloadingKeys: [...s.downloadingKeys, key] }));
    useToastStore.getState().showToast(`正在下载「${song.name}」到本地…`, "info");
    try {
      await downloadSongToDisk(song, quality);
      invalidateResolvedAudio(song);
      await get().refreshDownloads();
      useToastStore.getState().showToast(`已离线保存「${song.name}」（含歌词与封面）`, "success");
    } catch (e) {
      useToastStore.getState().showToast(e instanceof Error ? e.message : "下载失败，请稍后重试", "error");
    } finally {
      set((s) => ({ downloadingKeys: s.downloadingKeys.filter((k) => k !== key) }));
    }
  },

  deleteDownloaded: async (key) => {
    try {
      const ok = await deleteDownloadedTrack(key);
      if (ok) {
        await get().refreshDownloads();
        useToastStore.getState().showToast("已删除本地离线文件", "info");
      }
    } catch {
      useToastStore.getState().showToast("删除本地文件失败", "error");
    }
  },

  updateSourcesConfig: async (patch) => {
    const merged: SourcesConfig = { ...get().sourcesConfig, ...patch };
    const saved = await saveSourcesConfig(merged);
    set({ sourcesConfig: saved });
    clearDeadTracks();
  },

  rescanLocalMusic: async () => {
    set({ localScanning: true });
    try {
      const songs = await scanLocalMusic();
      set({ localSongs: songs, localScanning: false });
    } catch {
      set({ localScanning: false });
    }
  },

  setShowQueue: (v) => set({ showQueue: v }),
  setShowFullPlayer: (v) => set({ showFullPlayer: v }),
  setTheme: (theme) => {
    saveStorage(STORAGE_KEYS.theme, theme);
    if (typeof document !== "undefined") {
      document.documentElement.classList.toggle("dark", theme === "dark");
      document.documentElement.classList.toggle("light", theme === "light");
    }
    set({ theme });
  },
  setAccent: (accent) => {
    saveStorage(STORAGE_KEYS.accent, accent);
    if (typeof document !== "undefined") {
      document.documentElement.dataset.accent = accent;
    }
    set({ accent });
  },
  setMiniMode: (v) => set({ miniMode: v }),
}));

// 快照落盘
let staticTimer: ReturnType<typeof setTimeout> | null = null;
let liveTimer: ReturnType<typeof setTimeout> | null = null;

function saveStatic() {
  staticTimer = null;
  const { currentSong, queue, queueIndex, sourceList, sourceIndex } = usePlayerStore.getState();
  saveStorage(PB_STATIC_KEY, { currentSong, queue, queueIndex, sourceList, sourceIndex });
}

function saveProgress() {
  liveTimer = null;
  const { currentSong, currentTime, duration } = usePlayerStore.getState();
  if (currentSong) saveStorage(PB_LIVE_KEY, { songKey: songKey(currentSong), currentTime, duration });
}

export function flushPlaybackSnapshot() {
  if (staticTimer) { clearTimeout(staticTimer); saveStatic(); }
  if (liveTimer) { clearTimeout(liveTimer); saveProgress(); }
  if (volumeSaveTimer) {
    clearTimeout(volumeSaveTimer);
    volumeSaveTimer = null;
    saveStorage(STORAGE_KEYS.volume, usePlayerStore.getState().volume);
  }
}

usePlayerStore.subscribe((state, prev) => {
  const staticChanged =
    state.currentSong !== prev.currentSong ||
    state.queue !== prev.queue ||
    state.queueIndex !== prev.queueIndex ||
    state.sourceList !== prev.sourceList ||
    state.sourceIndex !== prev.sourceIndex;
  const liveChanged =
    state.currentSong !== prev.currentSong ||
    Math.floor(state.currentTime) !== Math.floor(prev.currentTime) ||
    state.duration !== prev.duration;
  if (staticChanged) {
    if (staticTimer) clearTimeout(staticTimer);
    staticTimer = setTimeout(saveStatic, 800);
  }
  if (liveChanged && !liveTimer) liveTimer = setTimeout(saveProgress, 1000);
});
