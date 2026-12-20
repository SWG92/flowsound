import { useEffect, useRef } from "react";
import { audioPlayer } from "@/lib/audio-player";
import { flushPlaybackSnapshot, markTrackUnplayable, usePlayerStore } from "@/lib/store";
import { flushDesktopLibrarySave, initDesktopLibrarySync } from "@/lib/desktop-library";
import { fetchLyrics, pushDesktopLyrics, subscribeMediaCommands } from "@/lib/backend";
import { PERFORMANCE_KEY } from "@/lib/constants";

export function usePlayerRuntime(onFocusSearch: () => void, onToggleShortcuts?: () => void) {
  const currentSong = usePlayerStore((s) => s.currentSong);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const volume = usePlayerStore((s) => s.volume);
  const speed = usePlayerStore((s) => s.speed);
  const currentTime = usePlayerStore((s) => s.currentTime);
  const duration = usePlayerStore((s) => s.duration);
  const replayNonce = usePlayerStore((s) => s.replayNonce);
  const lyrics = usePlayerStore((s) => s.lyrics);
  const currentLyricIndex = usePlayerStore((s) => s.currentLyricIndex);
  const lyricTrans = usePlayerStore((s) => s.lyricTrans);
  const theme = usePlayerStore((s) => s.theme);
  const accent = usePlayerStore((s) => s.accent);
  const handledNonce = useRef(0);

  // 初始化主题、性能模式、桌面库同步与本地音源
  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    document.documentElement.classList.toggle("light", theme === "light");
    document.documentElement.dataset.accent = accent;
  }, [theme, accent]);

  useEffect(() => {
    try {
      if (localStorage.getItem(PERFORMANCE_KEY) === "1") {
        document.documentElement.classList.add("performance");
      }
    } catch { /* ignore */ }

    void initDesktopLibrarySync(() => {
      usePlayerStore.getState().refreshLibraryFromStorage();
    });
    void usePlayerStore.getState().initSources();

    const flush = () => {
      if (audioPlayer.isPlaying()) {
        usePlayerStore.getState().setCurrentTime(audioPlayer.getCurrentTime());
      }
      flushPlaybackSnapshot();
      flushDesktopLibrarySave();
    };
    const onVis = () => { if (document.visibilityState === "hidden") flush(); };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVis);

    let unsubMedia: (() => void) | undefined;
    void subscribeMediaCommands((cmd) => {
      const s = usePlayerStore.getState();
      if (cmd === "playpause") s.togglePlay();
      else if (cmd === "next") s.nextSong();
      else if (cmd === "prev") s.prevSong();
      else if (cmd === "sync-lyrics") {
        const cur = s.currentLyricIndex >= 0 ? s.lyrics[s.currentLyricIndex] : undefined;
        const nxt = s.currentLyricIndex >= 0 ? s.lyrics[s.currentLyricIndex + 1] : s.lyrics[0];
        pushDesktopLyrics({
          songName: s.currentSong?.name ?? "",
          artist: s.currentSong?.artists?.map((a) => a.name).join(" / ") ?? "",
          playing: s.isPlaying,
          line: cur?.text ?? "",
          trans: s.lyricTrans ? (cur?.transText ?? "") : "",
          nextLine: nxt?.text ?? "",
        });
      }
    }).then((fn) => { unsubMedia = fn; });

    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVis);
      unsubMedia?.();
    };
  }, []);

  // 启动恢复快照时补拉一次歌词
  useEffect(() => {
    if (!currentSong || replayNonce !== 0) return;
    let active = true;
    void fetchLyrics(currentSong).then((lines) => {
      const state = usePlayerStore.getState();
      if (active && state.currentSong === currentSong && lines.length) {
        state.setLyrics(lines);
      }
    });
    return () => { active = false; };
  }, [currentSong, replayNonce]);

  // 音频调度核心
  useEffect(() => {
    const url = currentSong?.url;
    const state = usePlayerStore.getState();
    if (!currentSong) return;
    if (!url) {
      if (isPlaying && !state.isLoading) {
        void state.playSong(currentSong, state.queue, state.sourceList, {
          freshUrl: true,
          startAt: state.currentTime,
        });
      }
      return;
    }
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
      void state.playSong(currentSong, state.queue, state.sourceList, {
        freshUrl: true,
        startAt: state.currentTime,
      });
    }
  }, [currentSong, replayNonce, isPlaying]);

  useEffect(() => { audioPlayer.setVolume(volume); }, [volume]);
  useEffect(() => { audioPlayer.setSpeed(speed); }, [speed]);

  // 音频起播超时/失败：立刻熔断当前死链并自动跳过，不卡死
  useEffect(() => {
    return audioPlayer.onLoadFail(() => {
      const state = usePlayerStore.getState();
      const song = state.currentSong;
      if (!song || !state.isPlaying) return false;
      markTrackUnplayable(song);
      if (state.queue.length > 1 || state.sourceList.length > 1) {
        state.nextSong(false);
        return true;
      }
      return false;
    });
  }, []);

  // 同步当前行到独立桌面悬浮歌词窗
  useEffect(() => {
    const cur = currentLyricIndex >= 0 ? lyrics[currentLyricIndex] : undefined;
    const nxt = currentLyricIndex >= 0 ? lyrics[currentLyricIndex + 1] : lyrics[0];
    pushDesktopLyrics({
      songName: currentSong?.name ?? "",
      artist: currentSong?.artists?.map((a) => a.name).join(" / ") ?? "",
      playing: isPlaying,
      line: cur?.text ?? "",
      trans: lyricTrans ? (cur?.transText ?? "") : "",
      nextLine: nxt?.text ?? "",
    });
  }, [currentSong, isPlaying, lyrics, currentLyricIndex, lyricTrans]);

  // 文档标题与系统 MediaSession
  useEffect(() => {
    document.title = currentSong
      ? `${isPlaying ? "▶ " : ""}${currentSong.name} - ${currentSong.artists.map((a) => a.name).join(" / ")} · FlowSound`
      : "FlowSound";

    if ("mediaSession" in navigator && currentSong) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: currentSong.name,
        artist: currentSong.artists.map((a) => a.name).join(" / "),
        album: currentSong.album?.name || "",
        artwork: currentSong.album?.picUrl ? [{ src: currentSong.album.picUrl, sizes: "512x512" }] : [],
      });
      navigator.mediaSession.playbackState = isPlaying ? "playing" : "paused";
      const safeSet = (action: MediaSessionAction, handler: MediaSessionActionHandler) => {
        try {
          navigator.mediaSession.setActionHandler(action, handler);
        } catch { /* ignore unsupported action */ }
      };
      safeSet("play", () => usePlayerStore.getState().setPlaying(true));
      safeSet("pause", () => usePlayerStore.getState().setPlaying(false));
      safeSet("previoustrack", () => usePlayerStore.getState().prevSong());
      safeSet("nexttrack", () => usePlayerStore.getState().nextSong());
      safeSet("seekto", (d) => {
        if (typeof d.seekTime === "number") audioPlayer.seek(d.seekTime);
      });
      safeSet("seekbackward", (d) => {
        audioPlayer.seek(Math.max(0, audioPlayer.getCurrentTime() - (d.seekOffset ?? 10)));
      });
      safeSet("seekforward", (d) => {
        audioPlayer.seek(audioPlayer.getCurrentTime() + (d.seekOffset ?? 10));
      });
    }
  }, [currentSong, isPlaying]);

  // 同步系统 SMTC / MediaSession 播放进度
  const posSecond = Math.floor(currentTime);
  useEffect(() => {
    if (
      typeof navigator === "undefined" ||
      !("mediaSession" in navigator) ||
      typeof navigator.mediaSession.setPositionState !== "function" ||
      !currentSong ||
      !Number.isFinite(duration) ||
      duration <= 0
    ) {
      return;
    }
    try {
      navigator.mediaSession.setPositionState({
        duration,
        playbackRate: speed || 1,
        position: Math.max(0, Math.min(duration, currentTime)),
      });
    } catch { /* ignore */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentSong, isPlaying, duration, speed, posSecond]);

  // 全局快捷键
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const inInput = el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        onFocusSearch();
        return;
      }
      if (inInput) return;

      const s = usePlayerStore.getState();
      if (e.code === "Space") {
        e.preventDefault();
        if (el?.tagName === "BUTTON") el.blur();
        s.togglePlay();
      } else if ((e.ctrlKey || e.metaKey) && e.key === "ArrowRight") {
        e.preventDefault();
        s.nextSong();
      } else if ((e.ctrlKey || e.metaKey) && e.key === "ArrowLeft") {
        e.preventDefault();
        s.prevSong();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        audioPlayer.seek(audioPlayer.getCurrentTime() + 5);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        audioPlayer.seek(Math.max(0, audioPlayer.getCurrentTime() - 5));
      } else if ((e.ctrlKey || e.metaKey) && e.key === "ArrowUp") {
        e.preventDefault();
        s.setVolume(s.volume + 0.05);
      } else if ((e.ctrlKey || e.metaKey) && e.key === "ArrowDown") {
        e.preventDefault();
        s.setVolume(s.volume - 0.05);
      } else if (e.key.toLowerCase() === "m") {
        e.preventDefault();
        s.toggleMute();
      } else if ((e.key.toLowerCase() === "f" || e.key.toLowerCase() === "l") && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (s.currentSong) {
          e.preventDefault();
          s.setShowFullPlayer(!s.showFullPlayer);
        }
      } else if (e.key.toLowerCase() === "q" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        s.setShowQueue(!s.showQueue);
      } else if (e.key === "?" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        onToggleShortcuts?.();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onFocusSearch, onToggleShortcuts]);
}
