import { create } from "zustand";
import { songKey } from "./song-list";
import { saveStorage } from "./store-slices/persist";
import { createNavigationSlice } from "./store-slices/navigation-slice";
import {
  clearDeadInState,
  createPlaybackSlice,
  flushVolumeSave,
  markDeadInState,
  PB_LIVE_KEY,
  PB_STATIC_KEY,
} from "./store-slices/playback-slice";
import { createLibrarySlice } from "./store-slices/library-slice";
import { createMediaSlice } from "./store-slices/media-slice";
import { createUiSlice } from "./store-slices/ui-slice";
import type { PlayerState } from "./store-slices/types";
import type { Song } from "./types";

export type { PlayerState } from "./store-slices/types";
export { isTrackDead } from "./store-slices/dead-tracks";

/**
 * 全局播放器 Store：按职责拆分为 5 个切片（store-slices/*），此处只负责组合与快照落盘。
 * - navigation：路由与前进后退
 * - playback：当前播放、队列、歌词、音质与死链熔断
 * - library：收藏、黑名单、历史、歌单
 * - media：本地音乐、离线下载（含批量）与音源配置
 * - ui：主题、强调色与面板开关
 */
export const usePlayerStore = create<PlayerState>()((...a) => ({
  ...createNavigationSlice(...a),
  ...createPlaybackSlice(...a),
  ...createLibrarySlice(...a),
  ...createMediaSlice(...a),
  ...createUiSlice(...a),
}));

export function markTrackUnplayable(song: Song) {
  markDeadInState(usePlayerStore.setState, song);
}

export function clearDeadTracks() {
  clearDeadInState(usePlayerStore.setState);
}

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
  flushVolumeSave(usePlayerStore.getState().volume);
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
