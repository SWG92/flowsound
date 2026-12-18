"use client";

import { create } from "zustand";
import type { Song, PlayMode, LyricLine, MusicPlatform } from "./types";
import { getSongUrl, getLyrics, prefetchSongUrl, searchSongs } from "./api";
import { STORAGE_KEYS, MAX_HISTORY, THEME_COOKIE, AUDIO_QUALITY } from "./constants";
import { useToastStore } from "./toast-store";
import type { AudioQuality } from "./constants";
import { logError } from "./logger";
import { PLATFORMS } from "./platforms/types";
import { readBlacklist, songKey, playableSongs } from "./song-list";

interface PlayerState {
  // 当前播放
  currentSong: Song | null;
  audioSource: Song | null;
  switchingSource: MusicPlatform | null;
  switchSource: (platform: MusicPlatform | null) => Promise<void>;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  playMode: PlayMode;
  speed: number;

  // 播放队列
  queue: Song[];
  queueIndex: number;
  // 歌词
  lyrics: LyricLine[];
  currentLyricIndex: number;

  // 收藏（单一数据源）
  favorites: number[];      // 派生自 favoriteSongs
  favoriteSongs: Song[];
  blacklist: number[];
  playHistory: Song[];
  playCounts: Record<number, number>; // 听歌排行：歌曲ID → 播放次数

  // UI 状态
  showQueue: boolean;
  // 重播信号：playSong 每次递增。URL 不变（重播同曲）时 use-player 靠它触发 replay()
  replayNonce: number;
  isLoading: boolean;
  showFullPlayer: boolean; // 全屏播放页

  // 主题与设置
  theme: "light" | "dark";
  themePreset: ThemePreset; // 主题色预设（治愈紫/治愈橙/科技蓝）
  trialClip: boolean; // 当前歌为试听片段（实际音频短于元数据时长，多为 VIP 版权限制）
  audioQuality: AudioQuality;
  lyricTrans: boolean; // 歌词翻译显示（默认开：有翻译时显示译文行）
  setLyricTrans: (on: boolean) => void;

  // 播放来源列表：点播时所在页面列表及当前歌的位置。
  // 队列（用户加的歌）播完后按它顺序连播（"队列之外"的续播），session 内有效
  sourceList: Song[];
  sourceIndex: number;

  // 操作
  playSong: (song: Song, queue?: Song[], sourceList?: Song[], opts?: { freshUrl?: boolean; startAt?: number; alternatives?: Song[] }) => Promise<void>;
  togglePlay: () => void;
  setPlaying: (playing: boolean) => void;
  setCurrentTime: (time: number) => void;
  setDuration: (duration: number) => void;
  setVolume: (volume: number) => void;
  setPlayMode: (mode: PlayMode) => void;
  setSpeed: (speed: number) => void;
  nextSong: (fromEnd?: boolean) => void;
  prevSong: () => void;
  reorderQueue: (from: number, to: number) => void;
  removeFromQueue: (index: number) => void;
  clearQueue: () => void;
  appendQueue: (songs: Song[]) => number;
  playNext: (song: Song) => void;
  setCurrentLyricIndex: (index: number) => void;
  toggleFavorite: (song: Song) => void;
  isFavorite: (songId: number) => boolean;
  addToHistory: (song: Song) => void;
  clearHistory: () => void;
  setLyrics: (lyrics: LyricLine[]) => void;
  setShowQueue: (show: boolean) => void;
  setTheme: (theme: "light" | "dark") => void;
  setThemePreset: (preset: ThemePreset) => void;
  setAudioQuality: (quality: AudioQuality) => void;
  setTrialClip: (v: boolean) => void;
  setShowFullPlayer: (show: boolean) => void;
  sleepAtEndOfTrack: boolean; // 播完当前歌曲后停止（Apple Music "End of Track" 式睡眠定时）
  setSleepAtEndOfTrack: (on: boolean) => void;
}

// localStorage 工具函数
function loadFromStorage<T>(key: string, defaultValue: T): T {
  if (typeof window === "undefined") return defaultValue;
  try {
    const stored = localStorage.getItem(key);
    return stored ? JSON.parse(stored) : defaultValue;
  } catch {
    return defaultValue;
  }
}

function saveToStorage(key: string, value: unknown) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore
  }
}

/** 写入主题 Cookie（服务端根布局据此渲染首屏主题类） */
export function writeThemeCookie(theme: "light" | "dark") {
  if (typeof document === "undefined") return;
  try {
    document.cookie = `${THEME_COOKIE}=${theme}; path=/; max-age=31536000; SameSite=Lax`;
  } catch {
    // ignore
  }
}

// 兼容旧数据，损坏的单个条目不应让整个播放器无法启动。
function isSong(value: unknown): value is Song {
  const s = value as Partial<Song> | null;
  return !!s && Number.isFinite(s.id) && typeof s.name === "string" &&
    Array.isArray(s.artists) && s.artists.every((artist) => typeof artist?.name === "string");
}

function validSongs(value: unknown): Song[] {
  return Array.isArray(value) ? value.filter(isSong) : [];
}

const initialFavoriteSongs = validSongs(loadFromStorage(STORAGE_KEYS.favorites, []));
const initialHistory = validSongs(loadFromStorage(STORAGE_KEYS.history, []));
const initialPlayCounts = loadFromStorage<Record<number, number>>(STORAGE_KEYS.playCounts, {}) ?? {};
const initialVolume = loadFromStorage<number>(STORAGE_KEYS.volume, 0.8);
const initialPlayMode = loadFromStorage<PlayMode>(STORAGE_KEYS.playMode, "list");
const initialSpeed = loadFromStorage<number>(STORAGE_KEYS.speed, 1);
const initialAudioQuality = loadFromStorage<AudioQuality>(STORAGE_KEYS.audioQuality, "high");
// 歌词翻译显示：默认开（有翻译时显示译文行）
const initialLyricTrans = loadFromStorage<boolean>(STORAGE_KEYS.lyricTrans, true);

// 首屏主题以服务端渲染的 html class 为准（它来自 Cookie）：这样客户端首次渲染与
// 服务端完全一致，不会出现 hydration 不匹配；老用户（只有 localStorage、没有 Cookie）
// 由 ThemeProvider 在挂载后补写 Cookie 并同步主题。
function readInitialTheme(): "light" | "dark" {
  if (typeof document !== "undefined") {
    const cls = document.documentElement.classList;
    if (cls.contains("dark")) return "dark";
    if (cls.contains("light")) return "light";
  }
  return loadFromStorage<"light" | "dark">("flowsound_theme", "light");
}
const initialTheme = readInitialTheme();

/** 主题色预设：aurora=治愈紫（默认） sunset=治愈橙 ocean=科技蓝 */
export type ThemePreset = "aurora" | "sunset" | "ocean";
const initialThemePreset = loadFromStorage<ThemePreset>("flowsound_theme_preset", "aurora");

// 从 favoriteSongs 派生 favorites ID 列表
const initialFavorites = initialFavoriteSongs.map((s) => s.id);

// 防止并发播放的 generation counter
let playGeneration = 0;
let sourceProbe: AbortController | undefined;

// 仅在用户手动换源时预检。拿到地址不代表浏览器能解码，预检期间不卸载原音轨。
function checkSource(url: string, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const audio = new Audio();
    const finish = (ok: boolean) => {
      audio.onloadedmetadata = audio.onerror = null;
      signal.removeEventListener("abort", cancel);
      clearTimeout(timer);
      audio.removeAttribute("src");
      audio.load();
      resolve(ok);
    };
    const cancel = () => finish(false);
    const timer = setTimeout(cancel, 8000);
    signal.addEventListener("abort", cancel, { once: true });
    audio.preload = "metadata";
    audio.onerror = cancel;
    audio.onloadedmetadata = () => {
      const position = usePlayerStore.getState().currentTime;
      finish(!Number.isFinite(audio.duration) || audio.duration > position);
    };
    audio.src = url;
  });
}

function sameSong(a: Song, b: Song) {
  return songKey(a) === songKey(b);
}

// 不同平台的同名翻唱、现场版可能排在原版之前。音频和歌词都需要匹配歌名与歌手。
function sameRecording(a: Song, b: Song) {
  const normalize = (s: string) => s.normalize("NFKC").replace(/\s+/g, "").toLowerCase();
  return !!a.name && !!b.name && normalize(a.name) === normalize(b.name) &&
    a.artists?.some((x) => x.name && b.artists?.some((y) => y.name && normalize(x.name) === normalize(y.name)));
}

const platforms: MusicPlatform[] = ["netease", "qq", "kugou"];

async function resolveAudio(song: Song, gen: number, freshUrl = false, target?: MusicPlatform, signal?: AbortSignal) {
  const platform = song.platform || "netease";
  const stale = () => gen !== playGeneration || signal?.aborted;
  let receivedResponse = false;
  if (!target || target === platform) {
    try {
      const url = await getSongUrl(song.id, undefined, platform, song.platformId, freshUrl);
      receivedResponse = true;
      if (url) return { url, match: song };
    } catch (error) { logError("源平台 URL 取址失败", { platform, error }); }
  }

  for (const other of platforms) {
    if (stale()) return;
    if (other === platform || (target && target !== other)) continue;
    try {
      // QQ 和酷狗的多关键词搜索容易返回空结果，按歌名搜后在本地校验歌手。
      const query = other !== "netease" ? song.name : `${song.name} ${song.artists?.[0]?.name || ""}`.trim();
      const { songs } = await searchSongs(query, 1, 10, other, signal);
      receivedResponse = true;
      if (stale()) return;
      const blocked = usePlayerStore.getState().blacklist;
      const match = songs.find((candidate) => candidate.fee !== 1 && !blocked.includes(candidate.id)
        && sameRecording(song, candidate)
        && (!song.duration || !candidate.duration || Math.abs(song.duration - candidate.duration) <= 12000));
      if (!match) continue;
      const url = await getSongUrl(match.id, undefined, other, match.platformId, freshUrl);
      if (url) return { url, match: { ...match, platform: other } };
    } catch (error) { logError("跨平台 URL 回退失败", { platform: other, error }); }
  }
  // 空地址可以自动跳过。所有平台均请求失败时停止，不对整张队列逐首发请求。
  return receivedResponse ? undefined : null;
}

// 歌词在音频就绪后独立加载。用此次播放对象判断归属，重播同曲也不会串入旧请求。
async function loadLyrics(song: Song, match: Song) {
  const active = () => usePlayerStore.getState().currentSong === song;
  const platform = match.platform || "netease";
  let lyrics: LyricLine[] = [];
  try {
    lyrics = await getLyrics(match.id, platform, match.platformId);
  } catch (error) { logError("歌词获取失败", { platform, error }); }

  for (const other of platforms) {
    if (!active() || lyrics.length || !song.name) break;
    if (other === platform) continue;
    try {
      const { songs } = await searchSongs(song.name, 1, 10, other);
      if (!active()) return;
      const candidate = songs.find((s) => sameRecording(song, s));
      if (candidate) lyrics = await getLyrics(candidate.id, other, candidate.platformId);
    } catch { /* 继续尝试下一平台 */ }
  }
  if (active() && lyrics.length) usePlayerStore.getState().setLyrics(lyrics);
}

// 随机顺序在首次切歌时创建。首曲固定为当前曲，剩余歌曲用 Fisher-Yates 洗牌。
// 单曲点播沿来源列表使用同一规则，上一首也能沿本轮实际播放顺序后退。
let shuffleKeys: string[] = [];

function shuffle(keys: string[]) {
  for (let i = keys.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [keys[i], keys[j]] = [keys[j], keys[i]];
  }
  return keys;
}

function syncShuffleOrder(list: Song[], current: Song) {
  const key = songKey(current);
  const remaining = new Set(list.map(songKey));
  if (!shuffleKeys.includes(key)) shuffleKeys = [key];
  shuffleKeys = shuffleKeys.filter((k) => remaining.delete(k));
  shuffleKeys = shuffleKeys.concat(shuffle([...remaining]));
}

// 仅在切歌时构建一次候选序列。不可用时沿相同方向继续，点播仍只把成功的那首放进队列。
function stepTrack(state: PlayerState, direction: 1 | -1, fromEnd = false) {
  const { currentSong, queue, queueIndex, sourceList, sourceIndex, playMode } = state;
  if (!currentSong || !queue.length) return;
  const blocked = new Set(state.blacklist);
  const allowed = (song: Song) => song.fee !== 1 && !blocked.has(song.id);
  const forward = direction === 1;
  const source = sourceIndex < 0 ? [] : forward
    ? sourceList.slice(sourceIndex + 1) : sourceList.slice(0, sourceIndex).reverse();
  let fromSource = queue.length === 1;
  let candidates: Song[];
  if (playMode === "single" && (forward || fromSource) && allowed(currentSong)) {
    candidates = [currentSong];
  } else if (playMode === "shuffle") {
    const playable = (fromSource ? sourceList : queue)
      .filter((song) => sameSong(song, currentSong) || allowed(song));
    syncShuffleOrder(playable, currentSong);
    const key = songKey(currentSong);
    const index = shuffleKeys.indexOf(key);
    if (forward && index === shuffleKeys.length - 1 && index > 0) {
      shuffle(shuffleKeys);
      if (shuffleKeys[0] === key) [shuffleKeys[0], shuffleKeys[1]] = [shuffleKeys[1], shuffleKeys[0]];
    }
    const tracks = new Map(playable.map((song) => [songKey(song), song]));
    const order = forward && index === shuffleKeys.length - 1 ? shuffleKeys :
      [...shuffleKeys.slice(index + 1), ...shuffleKeys.slice(0, index)];
    candidates = (forward ? order : order.reverse()).filter((k) => k !== key).map((k) => tracks.get(k)!);
  } else {
    const remaining = source.filter(allowed);
    if (fromEnd && queueIndex === queue.length - 1 && remaining.length && !sameSong(remaining[0], queue[0])) {
      fromSource = true;
    }
    if (fromSource) candidates = remaining;
    else {
      const others = [...queue.slice(queueIndex + 1), ...queue.slice(0, queueIndex)];
      candidates = (forward ? others : others.reverse()).filter(allowed);
    }
  }

  if (!candidates.length && (!fromSource || !fromEnd) && allowed(currentSong)) candidates = [currentSong];
  const [pick, ...alternatives] = candidates;
  if (pick) void state.playSong(pick, fromSource ? [pick] : queue, undefined, { alternatives });
}

// 音量的 localStorage 写入做尾部合并：滑块拖动/滚轮/睡眠渐弱会以最高 4 次/秒
// 的频率调 setVolume，状态需要即时更新，但没必要每次都同步写存储
let volumeSaveTimer: ReturnType<typeof setTimeout> | null = null;

// 播放快照持久化：刷新/重启后恢复"正在播放的歌 + 队列 + 进度"的界面现场。
// 拆双键写入：静态部分（歌/队列/来源列表，可达几百 KB）只在变化时防抖写入；
// 动态部分（进度/时长，几十字节）播放中每秒一次。旧实现每秒全量序列化大对象，
// 大队列下主线程每秒卡顿一次 + 无谓磁盘写入。
// 注意：不存/不恢复 isPlaying——启动一律暂停态，不自动播放（用户手动起播时
// 由 use-player 走 playSong 重新取址续播，快照 URL 过期也能跨平台找替代）。
const PB_STATIC_KEY = "flowsound_pb_static";
const PB_LIVE_KEY = "flowsound_pb_live";
// 旧版合并键：只读兼容（老用户首次启动自动迁移），写入一律走新双键
const PLAYBACK_SNAPSHOT_KEY = "flowsound_playback_snapshot";
interface PlaybackSnapshot {
  currentSong: Song | null;
  queue: Song[];
  queueIndex: number;
  currentTime: number;
  duration: number;
  sourceList: Song[];
  sourceIndex: number;
}
function loadPlaybackSnapshot(): PlaybackSnapshot | null {
  if (typeof window === "undefined") return null;
  try {
    let snap: Partial<PlaybackSnapshot> | null = null;
    const staticRaw = localStorage.getItem(PB_STATIC_KEY);
    if (staticRaw) {
      snap = JSON.parse(staticRaw);
      const liveRaw = localStorage.getItem(PB_LIVE_KEY);
      if (snap && liveRaw) {
        try {
          const live = JSON.parse(liveRaw);
          // 两个键可能来自不同标签页，或在不同时间写入。兼容旧版无标识的进度。
          if (!live.songKey || (snap.currentSong && live.songKey === songKey(snap.currentSong))) {
            snap.currentTime = live.currentTime;
            snap.duration = live.duration;
          }
        } catch { /* live 损坏时用静态里的值 */ }
      }
    } else {
      // 老用户迁移：旧单键里什么都有
      const legacy = localStorage.getItem(PLAYBACK_SNAPSHOT_KEY);
      if (legacy) snap = JSON.parse(legacy);
    }
    const currentSong = snap?.currentSong;
    if (snap && isSong(currentSong) && typeof currentSong.url === "string" && currentSong.url) {
      const queue = validSongs(snap.queue);
      const queueIndex = queue.findIndex((s) => sameSong(s, currentSong));
      const sourceList = validSongs(snap.sourceList);
      const duration = Number.isFinite(snap.duration) && snap.duration! > 0 ? snap.duration! : 0;
      const time = Number.isFinite(snap.currentTime) && snap.currentTime! > 0 ? snap.currentTime! : 0;
      return {
        currentSong,
        queue: queueIndex < 0 ? [currentSong] : queue,
        queueIndex: Math.max(0, queueIndex),
        currentTime: duration && time >= duration ? 0 : time,
        duration,
        sourceList,
        sourceIndex: sourceList.findIndex((s) => sameSong(s, currentSong)),
      };
    }
  } catch { /* ignore */ }
  return null;
}
const playbackSnapshot = loadPlaybackSnapshot();

export const usePlayerStore = create<PlayerState>((set, get) => ({
  currentSong: playbackSnapshot?.currentSong ?? null,
  audioSource: null,
  switchingSource: null,
  // 原曲负责收藏和队列位置，实际音源负责音质和歌词。查找期间原音轨继续播放。
  switchSource: async (target) => {
    sourceProbe?.abort();
    const { currentSong, isLoading } = get();
    if (!target || !currentSong || isLoading) {
      set({ switchingSource: null });
      return;
    }
    const gen = playGeneration;
    sourceProbe = new AbortController();
    const { signal } = sourceProbe;
    set({ switchingSource: target });
    const result = await resolveAudio(currentSong, gen, true, target, signal);
    const ready = result && await checkSource(result.url, signal).catch(() => false);
    if (signal.aborted || gen !== playGeneration || get().currentSong !== currentSong) return;
    sourceProbe = undefined;
    if (!result || !ready) {
      set({ switchingSource: null });
      useToastStore.getState().showToast(PLATFORMS[target].name + " 暂无匹配的可用音源，已保留原音源", "warning");
      return;
    }
    const updated = { ...currentSong, url: result.url };
    set({
      currentSong: updated, audioSource: result.match, switchingSource: null,
      lyrics: [], currentLyricIndex: -1, trialClip: false,
      replayNonce: get().replayNonce + 1,
    });
    void loadLyrics(updated, result.match);
    useToastStore.getState().showToast("已切换到" + PLATFORMS[target].name, "success");
  },
  // 启动一律暂停态：恢复界面现场但不自动出声
  isPlaying: false,
  currentTime: playbackSnapshot?.currentTime ?? 0,
  duration: playbackSnapshot?.duration ?? 0,
  volume: Number.isFinite(initialVolume) && initialVolume >= 0 && initialVolume <= 1 ? initialVolume : 0.8,
  playMode: ["list", "shuffle", "single"].includes(initialPlayMode) ? initialPlayMode : "list",
  speed: Number.isFinite(initialSpeed) && initialSpeed >= 0.5 && initialSpeed <= 2 ? initialSpeed : 1,
  queue: playbackSnapshot?.queue ?? [],
  queueIndex: playbackSnapshot?.queueIndex ?? -1,
  lyrics: [],
  currentLyricIndex: -1,
  favorites: initialFavorites,
  favoriteSongs: initialFavoriteSongs,
  blacklist: readBlacklist(),
  playHistory: initialHistory,
  playCounts: initialPlayCounts,
  showQueue: false,
  replayNonce: 0,
  isLoading: false,
  showFullPlayer: false,
  theme: initialTheme,
  themePreset: initialThemePreset,
  trialClip: false,
  audioQuality: Object.hasOwn(AUDIO_QUALITY, initialAudioQuality) ? initialAudioQuality : "high",
  lyricTrans: typeof initialLyricTrans === "boolean" ? initialLyricTrans : true,
  sourceList: playbackSnapshot?.sourceList ?? [],
  sourceIndex: playbackSnapshot?.sourceIndex ?? -1,

  // opts.freshUrl：跳过 URL 内存缓存重新取址（播放失败后的自动恢复用——
  // 缓存里的地址可能已过期，重新拿一份新的）
  playSong: async (song, queue, sourceList, opts) => {
    sourceProbe?.abort();
    const gen = ++playGeneration;
    set({ isLoading: true, switchingSource: null });

    const previousQueue = get().queue;
    const requestedSong = song;
    let newQueue = queue ?? previousQueue;
    let index = newQueue.findIndex((s) => sameSong(s, song));
    if (index < 0) {
      newQueue = [song];
      index = 0;
    }
    // 一次点播只遍历一轮，跳过 VIP，保留本次点播的来源。新的点播或暂停会取消旧请求。
    let resolved = await resolveAudio(song, gen, opts?.freshUrl);
    if (resolved === undefined) {
      const alternatives = opts?.alternatives ?? [...newQueue.slice(index + 1), ...newQueue.slice(0, index)];
      for (const candidate of alternatives) {
        if (gen !== playGeneration) return;
        if (candidate.fee === 1 || get().blacklist.includes(candidate.id)) continue;
        resolved = await resolveAudio(candidate, gen, opts?.freshUrl);
        if (resolved === null) break;
        if (resolved) {
          song = candidate;
          if (newQueue.length === 1) newQueue = [song];
          break;
        }
      }
    }
    if (gen !== playGeneration) return;
    if (opts?.alternatives && get().blacklist.includes(song.id)) {
      set({ isLoading: false });
      return;
    }
    if (!resolved) {
      set({ isLoading: false, ...(opts?.freshUrl ? { isPlaying: false } : {}) });
      const message = resolved === null ? "暂时无法连接音乐平台，请稍后重试" : "当前歌曲在所有平台均不可播放";
      useToastStore.getState().showToast(message, "error");
      return;
    }

    // 等待期间有拖动、移除或「下一首播放」操作，沿用编辑后的队列。
    if (newQueue === previousQueue && get().queue !== previousQueue) {
      newQueue = get().queue;
    }
    index = newQueue.findIndex((s) => sameSong(s, song));
    if (index < 0) {
      set({ isLoading: false });
      return;
    }
    const startAt = opts?.startAt && sameSong(requestedSong, song) ? opts.startAt : 0;

    // 本曲音质档对齐：当前档不可用时（如偏好停在已不可用的档），会话内对齐到
    // 该曲最高可用档。匿名场景 qualities 不含无损（服务端已按实测规则产出），
    // 偏好停无损时在此回落并同步持久化修正——避免每次启动多一次无谓的降级请求
    const available = resolved.match.qualities;
    if (available && available.length > 0 && !available.includes(get().audioQuality)) {
      const best = (["high", "standard", "smooth"] as const).find(
        (q) => available.includes(q)
      );
      if (best && best !== get().audioQuality) {
        set({ audioQuality: best });
        saveToStorage(STORAGE_KEYS.audioQuality, best);
        try {
          useToastStore.getState().showToast(`本曲最高支持${AUDIO_QUALITY[best].label}`, "info");
        } catch { /* ignore */ }
      }
    }

    // 记录播放来源：显式传入的列表优先；否则在当前来源列表中定位本歌，
    // 找不到（切到了别的列表的歌）就清除——避免沿错误的旧列表连播
    let src = get().sourceList;
    let srcIdx = -1;
    if (sourceList && sourceList.length > 0) {
      src = sourceList;
      srcIdx = sourceList.findIndex((s) => sameSong(s, song));
    } else if (src.length > 0) {
      srcIdx = src.findIndex((s) => sameSong(s, song));
      if (srcIdx < 0) src = [];
    }

    if (sourceList && sourceList !== get().sourceList) shuffleKeys = [];
    const songWithUrl = { ...song, url: resolved.url };
    set({
      currentSong: songWithUrl,
      audioSource: resolved.match,
      isPlaying: true,
      currentTime: startAt,
      duration: Number.isFinite(song.duration) ? Math.max(0, song.duration / 1000) : 0,
      trialClip: false,
      queue: newQueue,
      queueIndex: index,
      lyrics: [],
      currentLyricIndex: -1,
      isLoading: false,
      sourceList: src,
      sourceIndex: srcIdx,
      replayNonce: get().replayNonce + 1,
    });
    void loadLyrics(songWithUrl, resolved.match);
    if (!sameSong(song, requestedSong)) {
      useToastStore.getState().showToast("已跳过不可用歌曲，正在播放「" + song.name + "」", "info");
    } else if (!sameSong(song, resolved.match)) {
      useToastStore.getState().showToast("已自动换源至" + PLATFORMS[resolved.match.platform || "netease"].name, "info");
    }

    // 预加载下一首
    const nextIdx = index + 1;
    if (nextIdx < newQueue.length && newQueue[nextIdx].fee !== 1 && !get().blacklist.includes(newQueue[nextIdx].id)) {
      prefetchSongUrl(newQueue[nextIdx]);
    }
    // 失败后重取同一首的地址，不应重复累计播放次数。
    if (opts?.freshUrl && sameSong(song, requestedSong)) return;

    // 添加到播放历史
    get().addToHistory(song);

    // 累计播放次数（听歌排行），只保留次数最高的 300 首控制存储体积
    const counts = { ...loadFromStorage(STORAGE_KEYS.playCounts, get().playCounts) };
    counts[song.id] = (counts[song.id] || 0) + 1;
    const trimmed = Object.fromEntries(
      Object.entries(counts)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 300)
    );
    saveToStorage(STORAGE_KEYS.playCounts, trimmed);
    set({ playCounts: trimmed });
  },

  togglePlay: () => get().setPlaying(!get().isLoading && !get().isPlaying),
  setPlaying: (playing) => {
    if (playing) {
      if (get().currentSong) set({ isPlaying: true });
    } else {
      // 在取址过程中按暂停（快捷键、系统媒体键、睡眠计时器）也应生效。
      if (get().isLoading) playGeneration++;
      set({ isPlaying: false, isLoading: false });
    }
  },
  setCurrentTime: (time) => set({ currentTime: time }),
  setDuration: (duration) => set({ duration }),
  setVolume: (volume) => {
    set({ volume });
    if (volumeSaveTimer) clearTimeout(volumeSaveTimer);
    volumeSaveTimer = setTimeout(() => {
      volumeSaveTimer = null;
      saveToStorage(STORAGE_KEYS.volume, volume);
    }, 500);
  },
  setPlayMode: (mode) => {
    if (mode !== get().playMode) shuffleKeys = [];
    saveToStorage(STORAGE_KEYS.playMode, mode);
    set({ playMode: mode });
  },
  setSpeed: (speed) => {
    saveToStorage(STORAGE_KEYS.speed, speed);
    set({ speed });
  },

  nextSong: (fromEnd = false) => {
    if (fromEnd) set({ isPlaying: false, currentTime: 0 });
    stepTrack(get(), 1, fromEnd);
  },

  prevSong: () => stepTrack(get(), -1),

  // 拖拽排序：重排后同步修正 queueIndex，使其继续指向正在播放的歌曲
  reorderQueue: (from, to) => {
    const { queue, queueIndex, currentSong } = get();
    if (from < 0 || to < 0 || from >= queue.length || to >= queue.length) return;
    const reordered = [...queue];
    const [moved] = reordered.splice(from, 1);
    if (!moved) return;
    reordered.splice(to, 0, moved);
    const newIdx = currentSong
      ? reordered.findIndex((s) => sameSong(s, currentSong))
      : queueIndex;
    set({ queue: reordered, queueIndex: newIdx >= 0 ? newIdx : queueIndex });
  },

  // 从队列移除单曲（正在播放的不允许移除）
  removeFromQueue: (index) => {
    const { queue, queueIndex, currentSong } = get();
    if (index < 0 || index >= queue.length) return;
    if (currentSong && sameSong(queue[index], currentSong)) return;
    const newQueue = queue.filter((_, i) => i !== index);
    const newIdx = queueIndex > index ? queueIndex - 1 : queueIndex;
    set({ queue: newQueue, queueIndex: newIdx });
  },

  // 清空队列（保留正在播放的歌曲，保证 next/prev 不悬空）
  clearQueue: () => {
    const { currentSong } = get();
    if (get().isLoading) playGeneration++;
    shuffleKeys = [];
    set({ queue: currentSong ? [currentSong] : [], queueIndex: currentSong ? 0 : -1,
      sourceList: [], sourceIndex: -1, isLoading: false });
  },

  // 批量追加不改变当前曲目、进度和暂停状态。
  appendQueue: (songs) => {
    const { currentSong, queue, blacklist } = get();
    if (!currentSong) return 0;
    const seen = new Set(queue.map(songKey));
    const added = playableSongs(songs, blacklist).filter((song) => {
      const key = songKey(song);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (added.length) set({ queue: [...queue, ...added] });
    return added.length;
  },

  // 下一首播放：把歌曲插到当前播放歌曲之后（若已在队列其他位置则先移除，避免重复）
  playNext: (song) => {
    const { queue, queueIndex, currentSong } = get();
    if (queue.length === 0 || queueIndex < 0 || !currentSong) {
      // 没有播放上下文：直接把队列设为这一首并从它开始播
      get().playSong(song, [song]);
      return;
    }
    if (sameSong(currentSong, song)) return;
    // 目标原本排在当前曲前方时，移除后当前曲的下标会前移。
    const filtered = queue.filter((s) => !sameSong(s, song));
    const currentIndex = filtered.findIndex((s) => sameSong(s, currentSong));
    filtered.splice(currentIndex + 1, 0, song);
    if (get().playMode === "shuffle") {
      syncShuffleOrder(filtered, currentSong);
      shuffleKeys = shuffleKeys.filter((k) => k !== songKey(song));
      shuffleKeys.splice(shuffleKeys.indexOf(songKey(currentSong)) + 1, 0, songKey(song));
    }
    set({ queue: filtered, queueIndex: currentIndex });
  },

  setCurrentLyricIndex: (index) => set({ currentLyricIndex: index }),
  setLyrics: (lyrics) => set({ lyrics }),

  toggleFavorite: (song: Song) => {
    // 按用户看到的心形决定增删，写入前重读，保留其他标签页刚保存的歌曲。
    const remove = get().favorites.includes(song.id);
    try {
      const stored = JSON.parse(localStorage.getItem(STORAGE_KEYS.favorites) ?? "[]");
      if (!Array.isArray(stored) || !stored.every(isSong)) {
        useToastStore.getState().showToast("本地收藏格式异常，未覆盖原数据", "error");
        return;
      }
      const songs = stored.filter((s) => s.id !== song.id);
      if (!remove) {
        const copy = { ...song };
        delete copy.url;
        songs.push(copy);
      }
      localStorage.setItem(STORAGE_KEYS.favorites, JSON.stringify(songs));
      set({ favorites: songs.map((s) => s.id), favoriteSongs: songs });
    } catch {
      useToastStore.getState().showToast("收藏保存失败，请检查浏览器存储权限和剩余空间", "error");
    }
  },

  isFavorite: (songId) => get().favorites.includes(songId),

  addToHistory: (song) => {
    const history = validSongs(loadFromStorage(STORAGE_KEYS.history, get().playHistory));
    const filtered = history.filter((s) => !sameSong(s, song));
    const newHistory = [song, ...filtered].slice(0, MAX_HISTORY);
    saveToStorage(STORAGE_KEYS.history, newHistory);
    set({ playHistory: newHistory });
  },

  clearHistory: () => {
    try {
      localStorage.removeItem(STORAGE_KEYS.history);
      set({ playHistory: [] });
    } catch {
      useToastStore.getState().showToast("未能清空最近播放，请检查存储权限", "error");
    }
  },

  setShowQueue: (show) => set({ showQueue: show }),

  setTheme: (theme) => {
    saveToStorage("flowsound_theme", theme);
    // 同步写入 Cookie：根布局在服务端读取它并直接渲染出正确的 html class，
    // 这样首屏就是正确主题，不需要任何内联脚本（React 19 会警告组件内渲染 script）
    writeThemeCookie(theme);
    set({ theme });
  },

  setThemePreset: (preset) => {
    saveToStorage("flowsound_theme_preset", preset);
    // 写在 html 的 data-theme 上：globals.css 的预设块据此覆盖主题色相组
    if (typeof document !== "undefined") {
      if (preset === "aurora") delete document.documentElement.dataset.theme;
      else document.documentElement.dataset.theme = preset;
    }
    set({ themePreset: preset });
  },

  setAudioQuality: (quality) => {
    saveToStorage(STORAGE_KEYS.audioQuality, quality);
    set({ audioQuality: quality });
  },

  setTrialClip: (v) => set({ trialClip: v }),

  setLyricTrans: (on) => {
    saveToStorage(STORAGE_KEYS.lyricTrans, on);
    set({ lyricTrans: on });
  },


  setShowFullPlayer: (show) => {
    set({ showFullPlayer: show });
  },

  sleepAtEndOfTrack: false,
  setSleepAtEndOfTrack: (on) => set({ sleepAtEndOfTrack: on }),
}));

// 静态队列防抖，动态进度节流。连续播放时每秒都会产生新进度，不能用 1s 防抖，
// 否则倍速播放或后台节流时计时器会被反复取消，长时间没有一次落盘。
let staticTimer: ReturnType<typeof setTimeout> | null = null;
let liveTimer: ReturnType<typeof setTimeout> | null = null;

function saveStatic() {
  staticTimer = null;
  const { currentSong, queue, queueIndex, sourceList, sourceIndex } = usePlayerStore.getState();
  try {
    localStorage.setItem(PB_STATIC_KEY, JSON.stringify({ currentSong, queue, queueIndex, sourceList, sourceIndex }));
    localStorage.removeItem(PLAYBACK_SNAPSHOT_KEY);
  } catch { /* ignore */ }
}

function saveProgress() {
  liveTimer = null;
  const { currentSong, currentTime, duration } = usePlayerStore.getState();
  if (currentSong) saveToStorage(PB_LIVE_KEY, { songKey: songKey(currentSong), currentTime, duration });
}

export function flushPlaybackSnapshot() {
  if (staticTimer) {
    clearTimeout(staticTimer);
    saveStatic();
  }
  if (liveTimer) {
    clearTimeout(liveTimer);
    saveProgress();
  }
  if (volumeSaveTimer) {
    clearTimeout(volumeSaveTimer);
    volumeSaveTimer = null;
    saveToStorage(STORAGE_KEYS.volume, usePlayerStore.getState().volume);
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
    staticTimer = setTimeout(saveStatic, 1000);
  }
  if (liveChanged && !liveTimer) liveTimer = setTimeout(saveProgress, 1000);
});

/** 其他标签页和窗口对音乐库的变更，不必监听每秒写入的播放进度。 */
export function syncLibrary(event?: StorageEvent) {
  if (event && event.storageArea !== localStorage) return;
  const key = event?.key ?? null;
  if (key === STORAGE_KEYS.history || key === null) {
    usePlayerStore.setState({ playHistory: validSongs(loadFromStorage(STORAGE_KEYS.history, [])) });
  }
  if (key === STORAGE_KEYS.playCounts || key === null) {
    usePlayerStore.setState({ playCounts: loadFromStorage(STORAGE_KEYS.playCounts, {}) ?? {} });
  }
  if (key === STORAGE_KEYS.favorites || key === null) {
    const songs = validSongs(loadFromStorage(STORAGE_KEYS.favorites, []));
    usePlayerStore.setState({ favoriteSongs: songs, favorites: songs.map((s) => s.id) });
  }
  if (key === "flowsound_blacklist" || key === null) {
    usePlayerStore.setState({ blacklist: readBlacklist() });
  }
}
