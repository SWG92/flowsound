import { useEffect, useRef } from "react";
import { audioPlayer } from "@/lib/audio-player";
import { effectiveLyricTime } from "@/lib/lyric-time";
import { flushPlaybackSnapshot, markTrackUnplayable, usePlayerStore } from "@/lib/store";
import {
  flushDesktopLibrarySave,
  initDesktopLibrarySync,
  registerLibrarySnapshotProvider,
} from "@/lib/desktop-library";
import { songKey, type BlacklistEntry, type PlayCounts } from "@/lib/song-list";
import { coverImage } from "@/lib/utils";
import type { Playlist } from "@/lib/playlists";
import type { Song } from "@/lib/types";
import {
  fetchLyrics,
  pushDesktopLyrics,
  subscribeMediaCommands,
  type DesktopLyricsPayload,
} from "@/lib/backend";
import { PERFORMANCE_KEY } from "@/lib/constants";

function buildDesktopLyricsPayload(
  s: ReturnType<typeof usePlayerStore.getState>,
  rawTime: number,
  sentAtMs: number
): DesktopLyricsPayload {
  const cur = s.currentLyricIndex >= 0 ? s.lyrics[s.currentLyricIndex] : undefined;
  const nxt = s.currentLyricIndex >= 0 ? s.lyrics[s.currentLyricIndex + 1] : s.lyrics[0];
  const endTime = cur?.endTime ?? nxt?.time;
  return {
    songName: s.currentSong?.name ?? "",
    artist: s.currentSong?.artists?.map((a) => a.name).join(" / ") ?? "",
    playing: s.isPlaying,
    line: cur?.text ?? "",
    trans: s.lyricTrans ? (cur?.transText ?? "") : "",
    nextLine: nxt?.text ?? "",
    syllables: cur?.syllables,
    endTime: typeof endTime === "number" && Number.isFinite(endTime) ? endTime : undefined,
    lyricTime: effectiveLyricTime(rawTime, s.speed, s.lyricOffset),
    sentAtMs,
    speed: s.speed,
  };
}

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
  const lyricOffset = usePlayerStore((s) => s.lyricOffset);
  const theme = usePlayerStore((s) => s.theme);
  const accent = usePlayerStore((s) => s.accent);
  const handledNonce = useRef(0);
  const lyricAnchorRef = useRef({ rawTime: 0, atMs: 0, playing: false, speed: 1 });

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

    registerLibrarySnapshotProvider(
      () => {
        const s = usePlayerStore.getState();
        return {
          flowsound_playlists: JSON.stringify(s.playlists),
          flowsound_favorite_songs: JSON.stringify(s.favoriteSongs),
          flowsound_blacklist: JSON.stringify(s.blacklist),
          flowsound_blacklist_songs: JSON.stringify(s.blacklistSongs),
          flowsound_history: JSON.stringify(s.playHistory),
          flowsound_play_counts: JSON.stringify(s.playCounts),
        };
      },
      (snapshot) => {
        const parseOr = <T,>(raw: string | undefined, fb: T): T => {
          if (!raw) return fb;
          try { return JSON.parse(raw) as T; } catch { return fb; }
        };
        const favoriteSongs = parseOr<Song[]>(snapshot.flowsound_favorite_songs, []);
        usePlayerStore.setState({
          favoriteSongs,
          favorites: favoriteSongs.map((s) => s.id),
          favoriteKeys: favoriteSongs.map(songKey),
          playHistory: parseOr<Song[]>(snapshot.flowsound_history, []),
          playCounts: parseOr<PlayCounts>(snapshot.flowsound_play_counts, {}),
          blacklist: parseOr<BlacklistEntry[]>(snapshot.flowsound_blacklist, []),
          blacklistSongs: parseOr<Song[]>(snapshot.flowsound_blacklist_songs, []),
          playlists: parseOr<Playlist[]>(snapshot.flowsound_playlists, []),
        });
      }
    );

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
        const now = Date.now();
        const rawTime =
          s.isPlaying && audioPlayer.isPlaying()
            ? audioPlayer.getCurrentTime()
            : s.currentTime;
        lyricAnchorRef.current = {
          rawTime,
          atMs: now,
          playing: s.isPlaying,
          speed: s.speed,
        };
        pushDesktopLyrics(buildDesktopLyricsPayload(s, rawTime, now));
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

  // 同步当前行与逐字时钟锚点到独立桌面悬浮歌词窗（仅在行切换、播放态/倍速/偏移变更或跳播时发 IPC）
  useEffect(() => {
    const s = usePlayerStore.getState();
    const now = Date.now();
    const rawTime =
      s.isPlaying && audioPlayer.isPlaying()
        ? audioPlayer.getCurrentTime()
        : s.currentTime;
    lyricAnchorRef.current = {
      rawTime,
      atMs: now,
      playing: s.isPlaying,
      speed: s.speed,
    };
    pushDesktopLyrics(buildDesktopLyricsPayload(s, rawTime, now));
  }, [currentSong, isPlaying, lyrics, currentLyricIndex, lyricTrans, speed, lyricOffset]);

  // 句内拖动进度条或快捷键跳播检测：偏离预期推进时间 > 0.65s 时重发一次时间锚点，正常 200ms 播放步进零 IPC
  useEffect(() => {
    const anchor = lyricAnchorRef.current;
    const now = Date.now();
    const elapsedSec = anchor.playing
      ? Math.max(0, (now - anchor.atMs) / 1000) * (anchor.speed || 1)
      : 0;
    const expectedTime = anchor.rawTime + elapsedSec;
    if (Math.abs(currentTime - expectedTime) <= 0.65) return;
    const s = usePlayerStore.getState();
    lyricAnchorRef.current = {
      rawTime: currentTime,
      atMs: now,
      playing: s.isPlaying,
      speed: s.speed,
    };
    pushDesktopLyrics(buildDesktopLyricsPayload(s, currentTime, now));
  }, [currentTime]);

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
        artwork: currentSong.album?.picUrl
          ? [{ src: currentSong.platform === "local" ? currentSong.album.picUrl : coverImage(currentSong, 320), sizes: "320x320" }]
          : [],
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
