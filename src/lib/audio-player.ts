"use client";

import { getSongUrl, prefetchSongUrl } from "./api";
import { lyricIndex } from "./lyric-time";
import { songKey, isBlocked } from "./song-list";
import { playbackStep } from "./playback-order";
import { usePlayerStore } from "./store";
import { useToastStore } from "./toast-store";
import { useEQStore } from "./eq-store";
import { setupEQForElement, clearActiveEQFor, setEQBypass, applyBands, getAnalyser, probeCors } from "./equalizer";
import { logError } from "./logger";

type SongStartCallback = (el: HTMLAudioElement) => void;
type PlayStateCallback = (playing: boolean) => void;

interface TrackSlot {
  el: HTMLAudioElement;
  cleanup: () => void;
}

interface StandbySlot {
  url: string;
  el: HTMLAudioElement;
  ready: boolean;
  cleanup: () => void;
}

function disposeElement(el: HTMLAudioElement, cleanup?: () => void) {
  cleanup?.();
  clearActiveEQFor(el);
  try {
    el.pause();
    el.removeAttribute("src");
    el.load();
  } catch { /* ignore */ }
}

// 全局单例原生双轨音频引擎（直接管理 HTMLAudioElement，无第三方音频池耦合）
class AudioPlayer {
  private static instance: AudioPlayer;
  private active: TrackSlot | null = null;
  private loaded = false;
  private animFrame = 0;
  private isUpdating = false;
  private standby?: StandbySlot;
  private candidate?: ReturnType<typeof usePlayerStore.getState>["currentSong"];
  private handingOff = false;
  private backgroundCheck?: ReturnType<typeof setInterval>;
  private preparedFor?: ReturnType<typeof usePlayerStore.getState>;
  private endTimeout: ReturnType<typeof setTimeout> | null = null;

  private songStartCallbacks = new Set<SongStartCallback>();
  private playStateCallbacks = new Set<PlayStateCallback>();
  private loadFailCallbacks = new Set<(url: string, position: number) => boolean>();
  private isSeeking = false;

  // EQ 静音看门狗：跨域异常导致 Web Audio 无输出时自动回退直连播放
  private eqWatchdog: ReturnType<typeof setInterval> | null = null;
  private eqSilentCount = 0;

  private lastUrl = "";
  private lastVolume = 0.8;
  private sleepGain = 1;
  private lastSpeed = 1;
  private pendingSeek = 0;

  private playToken = 0;
  private loadRetryCount = 0;

  private constructor() {}

  static getInstance(): AudioPlayer {
    if (!AudioPlayer.instance) AudioPlayer.instance = new AudioPlayer();
    return AudioPlayer.instance;
  }

  getAudioElement(): HTMLAudioElement | null {
    return this.active?.el ?? null;
  }

  isPlaying(): boolean {
    const el = this.active?.el;
    return !!el && !el.paused && !el.ended;
  }

  onSongStart(cb: SongStartCallback): () => void {
    this.songStartCallbacks.add(cb);
    return () => { this.songStartCallbacks.delete(cb); };
  }

  onPlayStateChange(cb: PlayStateCallback): () => void {
    this.playStateCallbacks.add(cb);
    return () => { this.playStateCallbacks.delete(cb); };
  }

  onLoadFail(cb: (url: string, position: number) => boolean): () => void {
    this.loadFailCallbacks.add(cb);
    return () => { this.loadFailCallbacks.delete(cb); };
  }

  private notifySongStart() {
    if (!this.active) return;
    for (const cb of this.songStartCallbacks) cb(this.active.el);
  }

  private notifyPlayState(playing: boolean) {
    for (const cb of this.playStateCallbacks) cb(playing);
  }

  hasSource() {
    return !!this.lastUrl;
  }

  canReplay(url: string) {
    return url === this.lastUrl && !!this.active && this.loaded;
  }

  private discardStandby() {
    this.preparedFor = undefined;
    this.candidate = undefined;
    if (this.standby) {
      disposeElement(this.standby.el, this.standby.cleanup);
      this.standby = undefined;
    }
  }

  private prepareNext() {
    const state = usePlayerStore.getState();
    const saveData = typeof navigator !== "undefined" &&
      (navigator as Navigator & { connection?: { saveData: boolean } }).connection?.saveData;
    if (!state.isPlaying || state.isLoading || state.sleepAtEndOfTrack || state.playMode !== "list"
      || useEQStore.getState().enabled || saveData) {
      this.discardStandby();
      return;
    }
    const prev = this.preparedFor;
    if (prev && prev.queue === state.queue && prev.sourceList === state.sourceList && prev.blacklist === state.blacklist
      && prev.queueIndex === state.queueIndex && prev.sourceIndex === state.sourceIndex) return;
    const track = playbackStep(state, 1, true)?.song;
    this.discardStandby();
    this.preparedFor = state;
    if (!track || !state.currentSong || songKey(track) === songKey(state.currentSong)) return;
    this.candidate = track;
    const token = this.playToken;
    void getSongUrl(track.id, undefined, track.platform || "netease", track.platformId).then((url) => {
      if (!url || token !== this.playToken || this.candidate !== track || !this.isPlaying()) return;
      const el = new Audio();
      el.preload = "auto";
      el.volume = 0;
      const slot: StandbySlot = { url, el, ready: false, cleanup: () => {} };
      const onReady = () => { slot.ready = true; };
      const onError = () => {
        if (this.standby === slot) {
          disposeElement(el, slot.cleanup);
          this.standby = undefined;
        }
      };
      el.addEventListener("canplaythrough", onReady, { once: true });
      el.addEventListener("canplay", onReady, { once: true });
      el.addEventListener("error", onError, { once: true });
      slot.cleanup = () => {
        el.removeEventListener("canplaythrough", onReady);
        el.removeEventListener("canplay", onReady);
        el.removeEventListener("error", onError);
      };
      el.src = url;
      el.load();
      this.standby = slot;
    }).catch(() => {});
  }

  private reset() {
    this.discardStandby();
    this.handingOff = false;
    this.playToken++;
    this.lastUrl = "";
    this.pendingSeek = 0;
    this.loaded = false;
    this.stopInternal();
  }

  async play(
    url: string,
    volume: number,
    speed: number,
    opts?: { startAt?: number; isRetry?: boolean }
  ) {
    const promoted = this.standby?.url === url && this.standby.ready
      && !useEQStore.getState().enabled && !opts?.isRetry ? this.standby : null;
    if (promoted) {
      promoted.cleanup();
      this.standby = undefined;
      if (this.handingOff && this.active && this.isPlaying()) {
        const tail = this.active;
        this.active = null;
        setTimeout(() => disposeElement(tail.el, tail.cleanup), 100);
      }
    }
    this.reset();
    const playToken = this.playToken;
    if (!opts?.isRetry) this.loadRetryCount = 0;

    this.lastUrl = url;
    this.lastVolume = volume;
    this.lastSpeed = speed;
    this.pendingSeek = opts?.startAt ?? 0;

    const eqEnabled = useEQStore.getState().enabled;
    let useCors = false;
    if (eqEnabled) {
      useCors = await probeCors(url);
      if (this.playToken !== playToken) return;
      if (!useCors) {
        try {
          useToastStore.getState().showToast("当前音源不支持均衡器，已按原音质播放", "warning");
        } catch { /* ignore */ }
      }
    }

    const isCurrent = () => this.playToken === playToken;
    let prefetched = false;
    let handledLoad = false;

    const el = promoted ? promoted.el : new Audio();
    if (!promoted) {
      el.preload = "auto";
      if (useCors) el.crossOrigin = "anonymous";
    }
    el.volume = Math.max(0, Math.min(1, this.lastVolume * this.sleepGain));
    el.playbackRate = this.lastSpeed;

    const handleLoaded = () => {
      if (!isCurrent() || handledLoad) return;
      handledLoad = true;
      this.loaded = true;
      const d = el.duration || 0;
      const state = usePlayerStore.getState();
      if (Number.isFinite(d) && d > 0) state.setDuration(d);
      const meta = state.currentSong;
      state.setTrialClip(!!meta?.duration && Number.isFinite(d) && d > 0 && d < (meta.duration / 1000) * 0.9);
      if (this.pendingSeek > 0) {
        const target = Number.isFinite(d) && d > 0 && this.pendingSeek >= d ? 0 : this.pendingSeek;
        this.pendingSeek = 0;
        this.seek(target);
      }
      if (state.isPlaying) this.resume();
    };

    const handlePlay = () => {
      if (!isCurrent()) return;
      if (!usePlayerStore.getState().isPlaying) {
        this.pause();
        return;
      }
      this.startTimeUpdate();
      this.notifyPlayState(true);
      this.notifySongStart();
      const state = usePlayerStore.getState();
      if (!prefetched && state.playMode === "list" && !state.sleepAtEndOfTrack) {
        prefetched = true;
        const explicit = state.queue.length > 1;
        const list = explicit ? state.queue : state.sourceList;
        const index = explicit ? state.queueIndex : state.sourceIndex;
        for (let i = 1; index >= 0 && i < list.length; i++) {
          if (!explicit && index + i >= list.length) break;
          const track = list[(index + i) % list.length];
          if (track.fee === 1 || isBlocked(track, state.blacklist)) continue;
          prefetchSongUrl(track);
          break;
        }
      }
      if (useCors) this.setupEQ();
    };

    const handlePause = () => {
      if (!isCurrent()) return;
      if (!this.isPlaying()) {
        this.stopTimeUpdate();
        this.notifyPlayState(false);
      }
    };

    const handleSeeked = () => {
      if (isCurrent() && !usePlayerStore.getState().isPlaying && this.isPlaying()) {
        this.pause();
      }
    };

    const handleEnded = () => {
      if (!isCurrent()) return;
      this.stopTimeUpdate();
      this.notifyPlayState(false);
      const current = usePlayerStore.getState();
      if (this.standby?.ready && current.isPlaying && !current.isLoading
        && !current.sleepAtEndOfTrack && current.playMode === "list" && !this.isPlaying()
        && playbackStep(current, 1, true)?.song === this.candidate) {
        current.nextSong();
        return;
      }
      this.endTimeout = setTimeout(() => {
        this.endTimeout = null;
        const state = usePlayerStore.getState();
        if (!isCurrent() || !state.isPlaying || state.isLoading || this.isPlaying()) return;
        if (state.sleepAtEndOfTrack) {
          state.setSleepAtEndOfTrack(false);
          state.setPlaying(false);
          state.setCurrentTime(0);
          return;
        }
        if (state.playMode === "single" && state.currentSong && !isBlocked(state.currentSong, state.blacklist)) {
          this.replay();
        } else {
          state.nextSong(true);
        }
      }, this.standby ? 0 : 100);
    };

    const handleError = () => {
      if (!isCurrent()) return;
      logError("Audio load error:", el.error?.message || el.error?.code || "unknown");
      const pos = this.pendingSeek || this.getCurrentTime();
      if (this.loadRetryCount < 1) {
        this.loadRetryCount++;
        setTimeout(() => {
          if (!isCurrent()) return;
          void this.play(url, this.lastVolume, this.lastSpeed, { startAt: pos, isRetry: true });
        }, 600);
        return;
      }
      this.reset();
      const state = usePlayerStore.getState();
      if (state.isLoading) return;
      for (const cb of this.loadFailCallbacks) {
        if (cb(url, pos)) return;
      }
      state.setPlaying(false);
      useToastStore.getState().showToast("歌曲加载失败，请切换音质或稍后重试", "error");
    };

    el.addEventListener("loadedmetadata", handleLoaded);
    el.addEventListener("canplay", handleLoaded);
    el.addEventListener("play", handlePlay);
    el.addEventListener("pause", handlePause);
    el.addEventListener("seeked", handleSeeked);
    el.addEventListener("ended", handleEnded);
    el.addEventListener("error", handleError);

    const cleanup = () => {
      el.removeEventListener("loadedmetadata", handleLoaded);
      el.removeEventListener("canplay", handleLoaded);
      el.removeEventListener("play", handlePlay);
      el.removeEventListener("pause", handlePause);
      el.removeEventListener("seeked", handleSeeked);
      el.removeEventListener("ended", handleEnded);
      el.removeEventListener("error", handleError);
    };

    this.active = { el, cleanup };

    if (promoted) {
      handleLoaded();
    } else {
      el.src = url;
      el.load();
    }
  }

  // ===== EQ 接入 =====

  private setupEQ(): boolean {
    if (!this.active) return false;
    const { enabled, bands } = useEQStore.getState();
    const ok = setupEQForElement(this.active.el, bands, enabled);
    if (ok && enabled) this.startEQWatchdog();
    return ok;
  }

  async enableEQNow() {
    const url = this.lastUrl;
    if (!this.active || !url) return;
    if (this.setupEQ()) return;

    const token = this.playToken;
    const ok = await probeCors(url);
    if (this.playToken !== token || !useEQStore.getState().enabled) return;
    if (!ok) {
      useEQStore.setState({ enabled: false });
      try { localStorage.setItem("flowsound_eq_enabled", "0"); } catch { /* ignore */ }
      try { useToastStore.getState().showToast("当前音源不支持均衡器，已关闭均衡器", "warning"); } catch { /* ignore */ }
      return;
    }
    this.restartCurrent();
  }

  private startEQWatchdog() {
    this.stopEQWatchdog();
    this.eqSilentCount = 0;
    this.eqWatchdog = setInterval(() => {
      const analyser = getAnalyser();
      if (!this.active || !analyser) return;
      if (this.lastVolume * this.sleepGain < 0.01 || !this.isPlaying()) {
        this.eqSilentCount = 0;
        return;
      }
      const buf = new Uint8Array(analyser.frequencyBinCount);
      analyser.getByteFrequencyData(buf);
      let hasSignal = false;
      for (let i = 0; i < buf.length; i++) {
        if (buf[i] > 0) { hasSignal = true; break; }
      }
      if (hasSignal) {
        this.eqSilentCount = 0;
        return;
      }
      this.eqSilentCount++;
      if (this.eqSilentCount >= 4) {
        this.stopEQWatchdog();
        useEQStore.setState({ enabled: false });
        try { localStorage.setItem("flowsound_eq_enabled", "0"); } catch { /* ignore */ }
        try { useToastStore.getState().showToast("当前音源不支持均衡器，已自动关闭", "warning"); } catch { /* ignore */ }
        this.restartCurrent();
      }
    }, 500);
  }

  stopEQWatchdog() {
    if (this.eqWatchdog) {
      clearInterval(this.eqWatchdog);
      this.eqWatchdog = null;
    }
    this.eqSilentCount = 0;
  }

  restartCurrent() {
    const url = this.lastUrl;
    if (!url || !this.active) return;
    const pos = this.getCurrentTime();
    void this.play(url, this.lastVolume, this.lastSpeed, { startAt: pos });
  }

  getCurrentTime(): number {
    const t = this.active?.el.currentTime;
    return typeof t === "number" && Number.isFinite(t) ? t : 0;
  }

  reloadAtPosition(url: string) {
    if (!this.hasSource()) return;
    void this.play(url, this.lastVolume, this.lastSpeed, {
      startAt: this.pendingSeek || this.getCurrentTime(),
    });
  }

  replay() {
    if (!this.active) return;
    const playing = this.isPlaying();
    this.seek(0);
    usePlayerStore.getState().setCurrentLyricIndex(-1);
    if (!playing) this.resume();
  }

  // ===== 基础控制 =====

  pause() {
    this.discardStandby();
    this.handingOff = false;
    if (this.endTimeout) {
      clearTimeout(this.endTimeout);
      this.endTimeout = null;
    }
    if (this.active && !this.active.el.paused) {
      this.active.el.pause();
    }
    this.stopTimeUpdate();
    this.notifyPlayState(false);
  }

  resume() {
    const el = this.active?.el;
    if (!el || !this.loaded || !el.paused) return;
    const token = this.playToken;
    const result = el.play();
    if (result && typeof result.catch === "function") {
      result.catch((err: unknown) => {
        if (this.playToken !== token) return;
        const name = (err as { name?: string } | null)?.name;
        if (name === "AbortError") return;
        const state = usePlayerStore.getState();
        if (!state.isPlaying || state.isLoading) return;
        logError("Audio play error:", err);
        this.stopTimeUpdate();
        this.notifyPlayState(false);
        state.setPlaying(false);
        useToastStore.getState().showToast("播放未能启动，请点击播放重试", "warning");
      });
    }
  }

  setSeeking(seeking: boolean) {
    this.isSeeking = seeking;
  }

  seek(time: number) {
    const state = usePlayerStore.getState();
    if (!state.currentSong || !Number.isFinite(time)) return;
    const target = Math.max(0, Math.min(time, state.duration || Infinity));
    if (this.active && this.loaded) this.active.el.currentTime = target;
    else if (this.hasSource()) this.pendingSeek = target;
    state.setCurrentTime(target);
  }

  setVolume(volume: number) {
    this.lastVolume = volume;
    if (this.active) {
      this.active.el.volume = Math.max(0, Math.min(1, volume * this.sleepGain));
    }
  }

  setSleepGain(gain: number) {
    this.sleepGain = Math.max(0, Math.min(1, gain));
    if (this.active) {
      this.active.el.volume = Math.max(0, Math.min(1, this.lastVolume * this.sleepGain));
    }
  }

  setSpeed(speed: number) {
    this.lastSpeed = speed;
    if (this.active) this.active.el.playbackRate = speed;
  }

  private stopInternal() {
    this.stopEQWatchdog();
    if (this.endTimeout) {
      clearTimeout(this.endTimeout);
      this.endTimeout = null;
    }
    this.stopTimeUpdate();
    if (this.active) {
      const slot = this.active;
      this.active = null;
      disposeElement(slot.el, slot.cleanup);
    }
    this.notifyPlayState(false);
  }

  private startTimeUpdate() {
    if (this.isUpdating) return;
    this.isUpdating = true;
    this.backgroundCheck = setInterval(() => {
      if (typeof document === "undefined" || !document.hidden || !this.isPlaying() || !this.active) return;
      const d = this.active.el.duration;
      const remaining = Number.isFinite(d) ? d - this.getCurrentTime() : 0;
      if (remaining > 0 && remaining <= 18 * this.lastSpeed) this.prepareNext();
    }, 2000);

    let lastStoreUpdate = 0;
    const STORE_UPDATE_INTERVAL = 250;

    const update = () => {
      if (!this.active || !this.isUpdating) {
        this.isUpdating = false;
        return;
      }

      try {
        const el = this.active.el;
        const time = el.currentTime;
        const duration = el.duration;
        if (typeof time === "number" && Number.isFinite(time)) {
          const now = performance.now();
          if (!this.isSeeking && now - lastStoreUpdate >= STORE_UPDATE_INTERVAL) {
            lastStoreUpdate = now;
            usePlayerStore.getState().setCurrentTime(time);
            const remaining = Number.isFinite(duration) ? duration - time : 0;
            if (remaining > 0 && remaining <= 18 * this.lastSpeed) this.prepareNext();
            else if (this.candidate) this.discardStandby();
          }

          const state = usePlayerStore.getState();
          if (this.standby && !this.handingOff && !this.isSeeking && !state.isLoading && state.isPlaying
            && state.playMode === "list" && !state.sleepAtEndOfTrack && !useEQStore.getState().enabled
            && Number.isFinite(duration) && duration - time <= 0.045 * this.lastSpeed && this.standby.ready
            && playbackStep(state, 1, true)?.song === this.candidate) {
            this.handingOff = true;
            state.nextSong();
          }
          const index = lyricIndex(state.lyrics, time, state.currentLyricIndex);
          if (index !== state.currentLyricIndex) state.setCurrentLyricIndex(index);
        }
      } catch { /* ignore */ }

      this.animFrame = requestAnimationFrame(update);
    };

    if (typeof requestAnimationFrame === "function") {
      this.animFrame = requestAnimationFrame(update);
    }
  }

  private stopTimeUpdate() {
    clearInterval(this.backgroundCheck);
    this.isUpdating = false;
    if (this.animFrame) {
      cancelAnimationFrame(this.animFrame);
      this.animFrame = 0;
    }
  }
}

export const audioPlayer = AudioPlayer.getInstance();

useEQStore.subscribe((state, prev) => {
  if (state.enabled !== prev.enabled) {
    if (state.enabled) {
      void audioPlayer.enableEQNow();
    } else {
      setEQBypass(true);
      audioPlayer.stopEQWatchdog();
    }
  } else if (state.bands !== prev.bands) {
    applyBands(state.bands);
  }
});
