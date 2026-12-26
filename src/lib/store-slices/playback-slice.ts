import { STORAGE_KEYS, AUDIO_QUALITY, type AudioQuality } from "../constants";
import { useToastStore } from "../toast-store";
import { PLATFORMS } from "../platforms/types";
import {
  clampLyricOffset,
  effectiveLyricTime,
  formatLyricOffset,
  lyricIndex,
  type LyricOffsetMap,
} from "../lyric-time";
import { playbackStep, resetShuffle, scheduleNext } from "../playback-order";
import { getPlayCount, isBlocked, playableSongs, songKey, type PlayCounts } from "../song-list";
import {
  fetchLyrics,
  getCachedResolvedAudio,
  invalidateResolvedAudio,
  prefetchSongAudio,
  resolveSongAudio,
  setTrayState,
} from "../backend";
import { scheduleDesktopLibrarySave } from "../desktop-library";
import type { PlayMode, Song } from "../types";
import { forgetDeadTracks, isTrackDead, rememberDeadTrack } from "./dead-tracks";
import { isSong, loadStorage, saveStorage, validSongs } from "./persist";
import type { PlaybackSlice, PlayerState, SliceCreator } from "./types";

type SetState = Parameters<SliceCreator<PlaybackSlice>>[0];
type GetState = () => PlayerState;

export const PB_STATIC_KEY = "flowsound_pb_static";
export const PB_LIVE_KEY = "flowsound_pb_live";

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

/** 把歌曲标记为不可播：记入死链熔断，并即时从队列剔除（保留当前曲索引一致） */
export function markDeadInState(set: SetState, song: Song) {
  const key = songKey(song);
  rememberDeadTrack(key);
  invalidateResolvedAudio(song);
  set((s) => {
    const deadKeys = s.deadKeys.includes(key) ? s.deadKeys : [...s.deadKeys, key];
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

export function clearDeadInState(set: SetState) {
  forgetDeadTracks();
  set({ deadKeys: [] });
}

const initVolume = loadStorage<number>(STORAGE_KEYS.volume, 0.8);
const initPlayMode = loadStorage<PlayMode>(STORAGE_KEYS.playMode, "list");
const initSpeed = loadStorage<number>(STORAGE_KEYS.speed, 1);
const initQuality = loadStorage<AudioQuality>(STORAGE_KEYS.audioQuality, "high");
const initCrossfade = loadStorage<number>(STORAGE_KEYS.crossfadeSec, 3);
const initSoftFade = loadStorage<boolean>(STORAGE_KEYS.softFade, true);
const initLyricTrans = loadStorage<boolean>(STORAGE_KEYS.lyricTrans, true);
const rawLyricOffsets = loadStorage<Record<string, unknown>>(STORAGE_KEYS.lyricOffsets, {});
const initLyricOffsets: LyricOffsetMap = Object.fromEntries(
  Object.entries(rawLyricOffsets && typeof rawLyricOffsets === "object" ? rawLyricOffsets : {})
    .filter(([, v]) => typeof v === "number" && Number.isFinite(v) && Math.abs(v) >= 0.01)
    .map(([k, v]) => [k, clampLyricOffset(v as number)])
);
const initSnap = loadSnapshot();

let playGeneration = 0;
let lastResyncedAudioKey = "";
let prefetchTimer: ReturnType<typeof setTimeout> | null = null;
let lastAudibleVolume = initVolume > 0 ? initVolume : 0.8;
let volumeSaveTimer: ReturnType<typeof setTimeout> | null = null;

/** 立即落盘尚在防抖中的音量（退出/刷新前调用） */
export function flushVolumeSave(volume: number) {
  if (!volumeSaveTimer) return;
  clearTimeout(volumeSaveTimer);
  volumeSaveTimer = null;
  saveStorage(STORAGE_KEYS.volume, volume);
}

/** 切歌稳定 450ms 后在后台静默预解析后续 2 首 + 上 1 首，点击下一首直接命中缓存瞬切 */
function schedulePrefetchUpcoming(get: GetState) {
  if (prefetchTimer) clearTimeout(prefetchTimer);
  prefetchTimer = setTimeout(() => {
    prefetchTimer = null;
    const state = get();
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

export const createPlaybackSlice: SliceCreator<PlaybackSlice> = (set, get) => ({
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
  crossfadeSec: Number.isFinite(initCrossfade) ? Math.max(0, Math.min(8, Math.round(initCrossfade))) : 3,
  softFade: typeof initSoftFade === "boolean" ? initSoftFade : true,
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
  lyricOffset: initSnap?.currentSong ? (initLyricOffsets[songKey(initSnap.currentSong)] ?? 0) : 0,
  lyricOffsets: initLyricOffsets,

  deadKeys: [],

  playSong: async (song, queue, sourceList, opts) => {
    const gen = ++playGeneration;
    const quality = get().audioQuality;
    const fastCached = !opts?.freshUrl && (song.platform === "local" || !!getCachedResolvedAudio(song, quality));
    // 命中预解析缓存或本地文件时 0ms 直接切歌，不闪加载转圈；仅冷查网络超过 120ms 才显示加载态
    let loadSpinnerTimer: ReturnType<typeof setTimeout> | null = null;
    set({ switchingSource: null });
    if (!fastCached) {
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
      markDeadInState(set, song);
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
            if (!miss.r) markDeadInState(set, miss.c);
          }
          break;
        }
        for (const miss of results) markDeadInState(set, miss.c);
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
    const nextLyricOffset = get().lyricOffsets[songKey(chosen)] ?? 0;
    lastResyncedAudioKey = "";
    set({
      currentSong: songWithUrl,
      audioSource: resolved.matched,
      isPlaying: true,
      currentTime: startAt,
      duration: Number.isFinite(chosen.duration) ? Math.max(0, chosen.duration / 1000) : 0,
      trialClip: false,
      queue: newQueue,
      queueIndex: index,
      lyricsLoading: chosen.platform !== "custom",
      lyrics: [],
      currentLyricIndex: -1,
      lyricOffset: nextLyricOffset,
      isLoading: false,
      sourceList: src,
      sourceIndex: srcIdx,
      replayNonce: get().replayNonce + 1,
    });

    setTrayState(true, chosen.name);
    schedulePrefetchUpcoming(get);

    // 异步拉取歌词（服务端/Rust 自动执行 YRC/KRC 毫秒级逐字升级与官方译文合并，优先使用实际播放音源时长）
    void (async () => {
      const resolvedDurMs =
        resolved.matched?.duration && resolved.matched.duration > 0
          ? resolved.matched.duration
          : chosen.duration;
      const lyricOpts = resolvedDurMs > 0 ? { durationMs: resolvedDurMs } : undefined;
      const primaryTarget =
        chosen.platform && chosen.platform !== "custom" && chosen.platform !== "bilibili"
          ? chosen
          : resolved.matched.platform && resolved.matched.platform !== "custom"
            ? resolved.matched
            : chosen;
      let lines = await fetchLyrics(primaryTarget, lyricOpts);
      if (!lines.length && songKey(resolved.matched) !== songKey(primaryTarget)) {
        lines = await fetchLyrics(resolved.matched, lyricOpts);
      }
      if (!lines.length && songKey(chosen) !== songKey(primaryTarget)) {
        lines = await fetchLyrics(chosen, lyricOpts);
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
    currentLyricIndex: lyricIndex(
      s.lyrics,
      effectiveLyricTime(t, s.speed, s.lyricOffset),
      s.currentLyricIndex
    ),
  })),
  setDuration: (d) => {
    set({ duration: d });
    const songAtCall = get().currentSong;
    if (
      !songAtCall ||
      !Number.isFinite(d) ||
      d <= 10 ||
      songAtCall.platform === "custom" ||
      songAtCall.platform === "local"
    ) {
      return;
    }
    const metaSec = songAtCall.duration > 0 ? songAtCall.duration / 1000 : 0;
    if (metaSec > 0 && Math.abs(d - metaSec) >= 2.0) {
      const resyncKey = `${songKey(songAtCall)}:${Math.round(d)}`;
      if (lastResyncedAudioKey !== resyncKey) {
        lastResyncedAudioKey = resyncKey;
        void fetchLyrics(songAtCall, { durationMs: Math.round(d * 1000) })
          .then((lines) => {
            if (lines.length > 0 && get().currentSong === songAtCall) {
              get().setLyrics(lines);
            }
          })
          .catch(() => {});
      }
    }
  },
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
  setCrossfadeSec: (sec) => {
    const clamped = Number.isFinite(sec) ? Math.max(0, Math.min(8, Math.round(sec))) : 0;
    saveStorage(STORAGE_KEYS.crossfadeSec, clamped);
    set({ crossfadeSec: clamped });
  },
  setSoftFade: (enabled) => {
    const next = Boolean(enabled);
    saveStorage(STORAGE_KEYS.softFade, next);
    set({ softFade: next });
  },
  setAudioQuality: (q) => {
    const prev = get().audioQuality;
    saveStorage(STORAGE_KEYS.audioQuality, q);
    set({ audioQuality: q });
    if (prev !== q) {
      clearDeadInState(set);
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
          set({ currentSong: { ...currentSong, url: undefined } });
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

  shuffleQueue: () => {
    const { queue, currentSong } = get();
    if (queue.length <= 2) return;
    const curKey = currentSong ? songKey(currentSong) : null;
    const pinned = curKey ? queue.find((s) => songKey(s) === curKey) : undefined;
    const pool = pinned ? queue.filter((s) => songKey(s) !== curKey) : [...queue];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const next = pinned ? [pinned, ...pool] : pool;
    resetShuffle();
    set({ queue: next, queueIndex: 0, sourceList: [], sourceIndex: -1 });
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
    currentLyricIndex: lyricIndex(
      lyrics,
      effectiveLyricTime(s.currentTime, s.speed, s.lyricOffset)
    ),
  })),
  setCurrentLyricIndex: (idx) => set({ currentLyricIndex: idx }),
  setLyricTrans: (v) => {
    saveStorage(STORAGE_KEYS.lyricTrans, v);
    set({ lyricTrans: v });
  },
  setLyricOffset: (offsetSec) => {
    const cur = get().currentSong;
    const clean = clampLyricOffset(offsetSec);
    const nextMap: LyricOffsetMap = { ...get().lyricOffsets };
    if (cur) {
      const k = songKey(cur);
      if (Math.abs(clean) < 0.01) {
        delete nextMap[k];
      } else {
        nextMap[k] = clean;
      }
      // 最多保留最近 400 首单曲校准值，防止存储无限增长
      const entries = Object.entries(nextMap);
      const trimmed = entries.length > 400 ? Object.fromEntries(entries.slice(-400)) : nextMap;
      saveStorage(STORAGE_KEYS.lyricOffsets, trimmed);
      set((s) => ({
        lyricOffset: clean,
        lyricOffsets: trimmed,
        currentLyricIndex: lyricIndex(
          s.lyrics,
          effectiveLyricTime(s.currentTime, s.speed, clean),
          s.currentLyricIndex
        ),
      }));
      return;
    }
    set({ lyricOffset: clean });
  },
  adjustLyricOffset: (deltaSec) => {
    const next = clampLyricOffset(get().lyricOffset + deltaSec);
    get().setLyricOffset(next);
    useToastStore.getState().showToast(
      Math.abs(next) < 0.01 ? "歌词偏移已归零" : `歌词校准 ${formatLyricOffset(next)}`,
      "info"
    );
  },
  resetLyricOffset: () => {
    get().setLyricOffset(0);
    useToastStore.getState().showToast("已重置当前歌曲歌词校准", "info");
  },
});
