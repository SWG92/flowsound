"use client";

import { useEffect, useRef } from "react";
import { audioPlayer } from "@/lib/audio-player";
import { usePlayerStore, flushPlaybackSnapshot, syncLibrary } from "@/lib/store";
import { flushDesktopLibrarySave, initDesktopLibrarySync } from "@/lib/desktop-library";
import { getLyrics } from "@/lib/api";

export function useAudioPlayer() {
  const currentSong = usePlayerStore((s) => s.currentSong);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const volume = usePlayerStore((s) => s.volume);
  const speed = usePlayerStore((s) => s.speed);
  const replayNonce = usePlayerStore((s) => s.replayNonce);
  const handledNonce = useRef(0);

  // 快照只恢复界面，不预载可能已经过期的音频。Strict Mode 重挂载时仍保持暂停。
  useEffect(() => {
    if (!currentSong || replayNonce !== 0) return;
    let active = true;
    getLyrics(currentSong.id, currentSong.platform, currentSong.platformId)
      .then((lyrics) => {
        const state = usePlayerStore.getState();
        if (active && state.currentSong === currentSong && lyrics.length) state.setLyrics(lyrics);
      })
      .catch(() => {});
    return () => { active = false; };
  }, [currentSong, replayNonce]);

  // 新取址、重播、播放/暂停只走一个调度入口，避免两条 effect 在加载时重复 play()。
  useEffect(() => {
    const url = currentSong?.url;
    if (!url) return;
    const state = usePlayerStore.getState();
    if (handledNonce.current !== replayNonce) {
      handledNonce.current = replayNonce;
      if (isPlaying && !state.currentTime && audioPlayer.canReplay(url)) {
        audioPlayer.replay();
      } else {
        void audioPlayer.play(url, state.volume, state.speed, { startAt: state.currentTime });
      }
    } else if (!isPlaying) {
      audioPlayer.pause();
    } else if (audioPlayer.hasSource()) {
      audioPlayer.resume();
    } else if (!state.isLoading) {
      // 恢复现场或加载失败后手动重试，重新取址并保留已拖动的进度。
      void state.playSong(currentSong, state.queue, state.sourceList, {
        freshUrl: true,
        startAt: state.currentTime,
      });
    }
  }, [currentSong, replayNonce, isPlaying]);

  useEffect(() => { audioPlayer.setVolume(volume); }, [volume]);
  useEffect(() => { audioPlayer.setSpeed(speed); }, [speed]);

  useEffect(() => {
    // 同一次点播最多重新取址恢复两次。短暂起播后再次断流也需计入预算。
    let previousRetry = -1;
    let failures = 0;
    return audioPlayer.onLoadFail((_url, pos) => {
      const state = usePlayerStore.getState();
      const song = state.currentSong;
      if (!song || !state.isPlaying) return false;
      if (state.replayNonce !== previousRetry) failures = 0;
      if (++failures > 2) return false;
      previousRetry = state.replayNonce + 1;
      void state.playSong(song, state.queue, state.sourceList, { freshUrl: true, startAt: pos });
      return true;
    });
  }, []);

  useEffect(() => {
    const flush = () => {
      // 后台标签页暂停 rAF，退出时从音频元素获取真实进度。
      if (audioPlayer.isPlaying()) {
        usePlayerStore.getState().setCurrentTime(audioPlayer.getCurrentTime());
      }
      flushPlaybackSnapshot();
      flushDesktopLibrarySave();
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("storage", syncLibrary);
    // 播放栏异步加载期间，其他窗口可能已经修改过音乐库；桌面端同步 userData/library.json。
    syncLibrary();
    void initDesktopLibrarySync(() => syncLibrary());
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("storage", syncLibrary);
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);
}
