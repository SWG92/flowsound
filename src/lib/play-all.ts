"use client";

import type { Song } from "./types";
import { playableSongs } from "./song-list";
import { usePlayerStore } from "./store";
import { useToastStore } from "./toast-store";

/** 点击时再次读取黑名单，只有首曲成功取址后才由 playSong 替换原队列。 */
export function playAll(songs: Song[]) {
  const list = playableSongs(songs);
  if (!list.length) {
    useToastStore.getState().showToast("当前列表没有可播放的歌曲", "info");
    return;
  }
  void usePlayerStore.getState().playSong(list[0], list, list);
}
