import { isBlocked, songKey, type BlacklistEntry } from "./song-list";
import type { PlayMode, Song } from "./types";

interface PlaybackContext {
  currentSong: Song | null;
  queue: Song[];
  queueIndex: number;
  sourceList: Song[];
  sourceIndex: number;
  blacklist: readonly BlacklistEntry[];
  playMode: PlayMode;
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

export function resetShuffle() {
  shuffleKeys = [];
}

export function scheduleNext(list: Song[], current: Song, song: Song) {
  syncShuffleOrder(list, current);
  shuffleKeys = shuffleKeys.filter((k) => k !== songKey(song));
  shuffleKeys.splice(shuffleKeys.indexOf(songKey(current)) + 1, 0, songKey(song));
}

// 单曲点播按来源列表续播。显式队列始终按编辑后的顺序循环。
export function playbackStep(state: PlaybackContext, direction: 1 | -1, fromEnd: boolean) {
  const { currentSong, queue, queueIndex, sourceList, sourceIndex, playMode } = state;
  if (!currentSong || !queue.length) return;
  const blocked = new Set(state.blacklist);
  const allowed = (song: Song) => song.fee !== 1 && !isBlocked(song, blocked);
  const forward = direction === 1;
  const fromSource = queue.length === 1;
  const key = songKey(currentSong);
  let candidates: Song[];
  if (playMode === "single" && fromEnd && allowed(currentSong)) {
    candidates = [currentSong];
  } else if (playMode === "shuffle") {
    const playable = (fromSource ? sourceList : queue)
      .filter((song) => songKey(song) === key || allowed(song));
    syncShuffleOrder(playable, currentSong);
    const index = shuffleKeys.indexOf(key);
    const restart = forward && index > 0 && index === shuffleKeys.length - 1;
    if (restart) {
      shuffle(shuffleKeys);
      if (shuffleKeys[0] === key) [shuffleKeys[0], shuffleKeys[1]] = [shuffleKeys[1], shuffleKeys[0]];
    }
    const tracks = new Map(playable.map((song) => [songKey(song), song]));
    const order = restart ? shuffleKeys : [...shuffleKeys.slice(index + 1), ...shuffleKeys.slice(0, index)];
    candidates = (forward ? order : order.reverse()).filter((k) => k !== key).map((k) => tracks.get(k)!);
  } else if (fromSource) {
    const remaining = sourceIndex < 0 ? [] : forward
      ? sourceList.slice(sourceIndex + 1) : sourceList.slice(0, sourceIndex).reverse();
    candidates = remaining.filter(allowed);
  } else {
    const others = [...queue.slice(queueIndex + 1), ...queue.slice(0, queueIndex)];
    candidates = (forward ? others : others.reverse()).filter(allowed);
  }
  if (!candidates.length && (!fromSource || !fromEnd) && allowed(currentSong)) candidates = [currentSong];
  const [song, ...alternatives] = candidates;
  if (song) return { song, queue: fromSource ? [song] : queue, alternatives };
}
