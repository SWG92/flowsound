import { effectiveLyricTime, lyricIndex } from "./lyric-time";
import { songKey, isBlocked } from "./song-list";
import { playbackStep } from "./playback-order";
import { reportPlaybackOutcome, resolveSongAudio } from "./backend";
import { usePlayerStore } from "./store";
import { useToastStore } from "./toast-store";
import { useEQStore } from "./eq-store";
import { setupEQForElement, clearActiveEQFor, updateAudioDSP, applyBands, getAnalyser } from "./equalizer";
import { effectiveCrossfadeSec, equalPowerGain, softRampGain } from "./audio-transitions";

type SongStartCallback = (el: HTMLAudioElement) => void;
type PlayStateCallback = (playing: boolean) => void;
type FadeCurve = "equalPower" | "soft";

interface TrackSlot {
  el: HTMLAudioElement;
  cleanup: () => void;
}

interface FadingTailSlot {
  slot: TrackSlot;
  frame: number;
}

interface RampOptions {
  durationMs: number;
  curve: FadeCurve;
  fromVolume?: number;
}

interface StandbySlot {
  url: string;
  el: HTMLAudioElement;
  ready: boolean;
  cleanup: () => void;
}

const LOAD_STALL_TIMEOUT_MS = 4200; // 4.2 秒起播看门狗：死链/限速卡住立刻放弃并切源或跳下一首

function disposeElement(el: HTMLAudioElement, cleanup?: () => void) {
  cleanup?.();
  clearActiveEQFor(el);
  try {
    el.pause();
    el.removeAttribute("src");
    el.load();
  } catch { /* ignore */ }
}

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
  private loadWatchdog: ReturnType<typeof setTimeout> | null = null;
  private prebufferTimer: ReturnType<typeof setTimeout> | null = null;

  private songStartCallbacks = new Set<SongStartCallback>();
  private playStateCallbacks = new Set<PlayStateCallback>();
  private loadFailCallbacks = new Set<(url: string, position: number) => boolean>();
  private isSeeking = false;

  private eqWatchdog: ReturnType<typeof setInterval> | null = null;
  private eqSilentCount = 0;

  private lastUrl = "";
  private lastVolume = 0.8;
  private sleepGain = 1;
  private lastSpeed = 1;
  private pendingSeek = 0;
  private playToken = 0;
  private fadeFrame = 0;
  private fadingTail: FadingTailSlot | null = null;
  private pausingFade = false;
  private pendingCrossfadeMs = 0;
  private pendingCrossfadeAt = 0;
  private loadStartAt = 0;
  private outcomeReportedToken = -1;

  private nowMs(): number {
    return typeof performance !== "undefined" ? performance.now() : Date.now();
  }

  private disposeFadingTail() {
    if (!this.fadingTail) return;
    const { slot, frame } = this.fadingTail;
    this.fadingTail = null;
    if (frame && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(frame);
    }
    disposeElement(slot.el, slot.cleanup);
  }

  /**
   * 将切歌退场的旧音轨移入唯一尾音槽位（最多同时存在 1 条淡出尾音）：
   * - 自然曲末交叉混音按等功率 `cos` 曲线平滑淡出；
   * - 手动切歌按 `160ms` 柔和微淡出，干脆利落且无爆音。
   */
  private fadeOutSlot(slot: TrackSlot, durationMs: number, curve: FadeCurve) {
    slot.cleanup();
    slot.cleanup = () => {};
    clearActiveEQFor(slot.el);
    this.disposeFadingTail();

    const startVol = slot.el.volume;
    if (
      startVol <= 0.01 ||
      durationMs <= 0 ||
      slot.el.paused ||
      slot.el.ended ||
      typeof requestAnimationFrame !== "function"
    ) {
      disposeElement(slot.el, slot.cleanup);
      return;
    }

    const baseTarget = Math.max(0, Math.min(1, this.lastVolume * this.sleepGain));
    const volRatio = baseTarget > 0.01 ? Math.min(1, startVol / baseTarget) : 1;
    const start = this.nowMs();
    const tailState: FadingTailSlot = { slot, frame: 0 };
    this.fadingTail = tailState;

    const step = (now: number) => {
      if (this.fadingTail !== tailState) return;
      if (slot.el.paused || slot.el.ended) {
        this.disposeFadingTail();
        return;
      }
      const p = Math.max(0, Math.min(1, (now - start) / durationMs));
      const gain = curve === "equalPower" ? equalPowerGain(p).fadeOut : 1 - softRampGain(p);
      const liveBase =
        baseTarget > 0.01
          ? Math.max(0, Math.min(1, this.lastVolume * this.sleepGain)) * volRatio
          : startVol;
      try {
        slot.el.volume = Math.max(0, Math.min(1, liveBase * gain));
      } catch { /* ignore */ }
      if (p < 1) {
        tailState.frame = requestAnimationFrame(step);
      } else {
        this.disposeFadingTail();
      }
    };

    tailState.frame = requestAnimationFrame(step);
  }

  private cancelFade() {
    if (this.fadeFrame && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(this.fadeFrame);
    }
    this.fadeFrame = 0;
  }

  /** 起播/恢复/等功率接管淡入，消除切歌与暂停恢复时的瞬态爆音 */
  private rampIn(el: HTMLAudioElement, opts: RampOptions) {
    this.cancelFade();
    this.pausingFade = false;
    const target = Math.max(0, Math.min(1, this.lastVolume * this.sleepGain));
    if (target <= 0.01 || opts.durationMs <= 0 || typeof requestAnimationFrame !== "function") {
      el.volume = target;
      return;
    }
    const fromVol = Math.max(0, Math.min(target, opts.fromVolume ?? 0));
    if (target - fromVol <= 0.005) {
      el.volume = target;
      return;
    }
    const start = this.nowMs();
    const { durationMs, curve } = opts;
    el.volume = fromVol;
    const fromRatio = target > 0 ? fromVol / target : 0;

    const step = (now: number) => {
      if (this.active?.el !== el || this.pausingFade || el.ended) {
        this.fadeFrame = 0;
        return;
      }
      const p = Math.max(0, Math.min(1, (now - start) / durationMs));
      const rawGain = curve === "equalPower" ? equalPowerGain(p).fadeIn : softRampGain(p);
      const gain = fromRatio + (1 - fromRatio) * rawGain;
      const liveTarget = Math.max(0, Math.min(1, this.lastVolume * this.sleepGain));
      try {
        el.volume = Math.max(0, Math.min(1, liveTarget * gain));
      } catch { /* ignore */ }
      if (p < 1) {
        this.fadeFrame = requestAnimationFrame(step);
      } else {
        this.fadeFrame = 0;
      }
    };
    this.fadeFrame = requestAnimationFrame(step);
  }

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
    return !!el && !el.paused && !el.ended && !this.pausingFade;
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

  private clearLoadWatchdog() {
    if (this.loadWatchdog) {
      clearTimeout(this.loadWatchdog);
      this.loadWatchdog = null;
    }
  }

  private discardStandby() {
    if (this.prebufferTimer) {
      clearTimeout(this.prebufferTimer);
      this.prebufferTimer = null;
    }
    this.preparedFor = undefined;
    this.candidate = undefined;
    if (this.standby) {
      disposeElement(this.standby.el, this.standby.cleanup);
      this.standby = undefined;
    }
  }

  /** 起播稳定 1.2 秒后提前解码缓冲下一首到备用槽位，任何时刻点下一首或曲末都能零卡顿无缝瞬切 */
  private schedulePrebufferNext() {
    if (this.prebufferTimer) clearTimeout(this.prebufferTimer);
    this.prebufferTimer = setTimeout(() => {
      this.prebufferTimer = null;
      this.prepareNext();
    }, 1200);
  }

  private prepareNext() {
    const state = usePlayerStore.getState();
    if (!state.isPlaying || state.isLoading || state.sleepAtEndOfTrack || state.playMode === "single") {
      this.discardStandby();
      return;
    }
    const prev = this.preparedFor;
    if (prev && prev.queue === state.queue && prev.sourceList === state.sourceList && prev.blacklist === state.blacklist
      && prev.queueIndex === state.queueIndex && prev.sourceIndex === state.sourceIndex && prev.playMode === state.playMode) return;
    const track = playbackStep(state, 1, false)?.song;
    this.discardStandby();
    this.preparedFor = state;
    if (!track || !state.currentSong || songKey(track) === songKey(state.currentSong)) return;
    this.candidate = track;
    const token = this.playToken;
    void resolveSongAudio(track, state.audioQuality).then((resolved) => {
      if (!resolved?.url || token !== this.playToken || this.candidate !== track || !this.isPlaying()) return;
      const el = new Audio();
      el.preload = "auto";
      const eqState = useEQStore.getState();
      if (
        resolved.url.startsWith("http://127.0.0.1:") ||
        resolved.url.startsWith("/") ||
        eqState.enabled ||
        eqState.loudnessNorm
      ) {
        el.crossOrigin = "anonymous";
      }
      el.volume = 0;
      const slot: StandbySlot = { url: resolved.url, el, ready: false, cleanup: () => {} };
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
      el.src = resolved.url;
      el.load();
      this.standby = slot;
    }).catch(() => {});
  }

  private reset() {
    this.clearLoadWatchdog();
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
    opts?: { startAt?: number }
  ) {
    const now = this.nowMs();
    const requestedCrossfadeMs =
      this.pendingCrossfadeMs > 0 && now - this.pendingCrossfadeAt < 2500
        ? this.pendingCrossfadeMs
        : 0;
    this.pendingCrossfadeMs = 0;
    this.pendingCrossfadeAt = 0;

    // 切歌前立即销毁任何历史在途尾音，严格限制同时最多 1 条尾音淡出
    this.disposeFadingTail();

    const promoted =
      this.standby?.url === url &&
      this.standby.ready &&
      (typeof this.standby.el.readyState !== "number" || this.standby.el.readyState >= 2)
        ? this.standby
        : null;
    if (promoted) {
      promoted.cleanup();
      this.standby = undefined;
    }

    const wasActivePlaying =
      !!this.active && !this.active.el.paused && !this.active.el.ended && !this.pausingFade;
    const outgoing = wasActivePlaying ? this.active : null;
    if (outgoing) {
      this.active = null;
    }

    this.reset();
    const playToken = this.playToken;

    this.lastUrl = url;
    this.lastVolume = volume;
    this.lastSpeed = speed;
    this.pendingSeek = opts?.startAt ?? 0;

    const isNaturalCrossfade = !!outgoing && requestedCrossfadeMs >= 1000;
    const isGaplessHandoff = !!outgoing && requestedCrossfadeMs > 0 && requestedCrossfadeMs < 1000;
    if (outgoing) {
      if (isNaturalCrossfade) {
        this.fadeOutSlot(outgoing, requestedCrossfadeMs, "equalPower");
      } else if (isGaplessHandoff) {
        this.fadeOutSlot(outgoing, requestedCrossfadeMs, "soft");
      } else {
        this.fadeOutSlot(outgoing, 160, "soft");
      }
    }

    const initialRamp: RampOptions = isNaturalCrossfade
      ? { durationMs: requestedCrossfadeMs, curve: "equalPower" }
      : isGaplessHandoff
        ? { durationMs: requestedCrossfadeMs, curve: "soft" }
        : { durationMs: 120, curve: "soft" };

    const isLocalProxy = url.startsWith("http://127.0.0.1:") || url.startsWith("/");
    const eqState = useEQStore.getState();
    const dspOn = eqState.enabled || eqState.loudnessNorm;
    const useCors = isLocalProxy || dspOn;

    const isCurrent = () => this.playToken === playToken;
    let handledLoad = false;

    const el = promoted ? promoted.el : new Audio();
    if (!promoted) {
      el.preload = "auto";
      if (useCors) el.crossOrigin = "anonymous";
    }
    el.volume = Math.max(0, Math.min(1, this.lastVolume * this.sleepGain));
    el.playbackRate = this.lastSpeed;

    const nowMs = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
    this.loadStartAt = nowMs();
    this.outcomeReportedToken = -1;
    const currentPlaybackPlatform = () => {
      const s = usePlayerStore.getState();
      return s.audioSource?.platform || s.currentSong?.platform;
    };
    const reportOnce = (ok: boolean) => {
      if (this.outcomeReportedToken === playToken) return;
      this.outcomeReportedToken = playToken;
      reportPlaybackOutcome(currentPlaybackPlatform(), ok, nowMs() - this.loadStartAt);
    };

    const failFast = () => {
      if (!isCurrent()) return;
      reportOnce(false);
      this.clearLoadWatchdog();
      const pos = this.pendingSeek || this.getCurrentTime();
      this.reset();
      const state = usePlayerStore.getState();
      if (state.isLoading) return;
      for (const cb of this.loadFailCallbacks) {
        if (cb(url, pos)) return;
      }
      state.setPlaying(false);
      useToastStore.getState().showToast("音频加载超时或失败，已跳过", "warning");
    };

    const handleLoaded = () => {
      if (!isCurrent() || handledLoad) return;
      handledLoad = true;
      this.loaded = true;
      this.clearLoadWatchdog();
      const d = el.duration || 0;
      const state = usePlayerStore.getState();
      if (Number.isFinite(d) && d > 0) state.setDuration(d);
      const meta = state.currentSong;
      state.setTrialClip(!!meta?.duration && Number.isFinite(d) && d > 0 && d < (meta.duration / 1000) * 0.88);
      if (this.pendingSeek > 0) {
        const target = Number.isFinite(d) && d > 0 && this.pendingSeek >= d ? 0 : this.pendingSeek;
        this.pendingSeek = 0;
        this.seek(target);
      }
      if (state.isPlaying) this.startOrResume(initialRamp);
    };

    const handlePlay = () => {
      if (!isCurrent()) return;
      if (!usePlayerStore.getState().isPlaying) {
        this.pause();
        return;
      }
      reportOnce(true);
      this.startTimeUpdate();
      this.notifyPlayState(true);
      this.notifySongStart();
      this.schedulePrebufferNext();
      const curEq = useEQStore.getState();
      if (useCors && (curEq.enabled || curEq.loudnessNorm)) {
        this.setupEQ();
      }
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
        && !current.sleepAtEndOfTrack && current.playMode !== "single" && !this.isPlaying()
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
      }, this.standby ? 0 : 80);
    };

    const handleError = () => {
      if (!isCurrent()) return;
      failFast();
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
      // 起播超时看门狗：死链卡死 4.2 秒直接触发 failFast 跳过
      this.loadWatchdog = setTimeout(() => {
        if (isCurrent() && !handledLoad) failFast();
      }, LOAD_STALL_TIMEOUT_MS);
      el.src = url;
      el.load();
    }
  }

  ensureVisualizerAnalyser(): AnalyserNode | null {
    const existing = getAnalyser();
    if (existing) return existing;
    if (!this.active || !this.loaded) return null;
    // 仅对本机 Rust StreamProxy（自带完整 CORS 头）自动挂载旁路分析节点，避免跨域静音风险
    if (this.lastUrl.startsWith("http://127.0.0.1:") && this.active.el.crossOrigin === "anonymous") {
      const { enabled, loudnessNorm, bands } = useEQStore.getState();
      if (setupEQForElement(this.active.el, bands, enabled, loudnessNorm)) {
        return getAnalyser();
      }
    }
    return null;
  }

  private setupEQ(): boolean {
    if (!this.active) return false;
    const { enabled, loudnessNorm, bands } = useEQStore.getState();
    const ok = setupEQForElement(this.active.el, bands, enabled, loudnessNorm);
    if (ok && (enabled || loudnessNorm)) this.startEQWatchdog();
    return ok;
  }

  async enableEQNow() {
    if (!this.active || !this.lastUrl) return;
    if (this.setupEQ()) return;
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
      if (buf.some((v) => v > 0)) {
        this.eqSilentCount = 0;
        return;
      }
      this.eqSilentCount++;
      if (this.eqSilentCount >= 4) {
        this.stopEQWatchdog();
        useEQStore.setState({ enabled: false, loudnessNorm: false });
        try {
          localStorage.setItem("flowsound_eq_enabled", "0");
          localStorage.setItem("flowsound_loudness_norm", "0");
        } catch { /* ignore */ }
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
    if (!this.lastUrl || !this.active) return;
    void this.play(this.lastUrl, this.lastVolume, this.lastSpeed, { startAt: this.getCurrentTime() });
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

  pause() {
    this.cancelFade();
    this.disposeFadingTail();
    this.pendingCrossfadeMs = 0;
    this.pendingCrossfadeAt = 0;
    this.clearLoadWatchdog();
    this.discardStandby();
    this.handingOff = false;
    if (this.endTimeout) {
      clearTimeout(this.endTimeout);
      this.endTimeout = null;
    }
    this.stopTimeUpdate();
    this.notifyPlayState(false);

    const el = this.active?.el;
    if (!el || el.paused) {
      this.pausingFade = false;
      return;
    }

    const softFade = usePlayerStore.getState().softFade;
    const startVol = el.volume;
    if (!softFade || typeof requestAnimationFrame !== "function" || startVol <= 0.01) {
      this.pausingFade = false;
      el.pause();
      return;
    }

    this.pausingFade = true;
    const start = this.nowMs();
    const durationMs = 180;
    const step = (now: number) => {
      if (!this.pausingFade || this.active?.el !== el) {
        this.fadeFrame = 0;
        return;
      }
      const p = Math.max(0, Math.min(1, (now - start) / durationMs));
      const gain = 1 - softRampGain(p);
      try {
        el.volume = Math.max(0, Math.min(1, startVol * gain));
      } catch { /* ignore */ }
      if (p < 1) {
        this.fadeFrame = requestAnimationFrame(step);
      } else {
        this.fadeFrame = 0;
        if (this.pausingFade && this.active?.el === el) {
          this.pausingFade = false;
          try { el.pause(); } catch { /* ignore */ }
        }
      }
    };
    this.fadeFrame = requestAnimationFrame(step);
  }

  resume() {
    const softFade = usePlayerStore.getState().softFade;
    this.startOrResume({
      durationMs: softFade ? 220 : 0,
      curve: "soft",
      fromVolume: this.pausingFade && this.active ? this.active.el.volume : 0,
    });
  }

  private startOrResume(rampOpts: RampOptions) {
    const el = this.active?.el;
    if (!el || !this.loaded || (!el.paused && !this.pausingFade)) return;
    const wasMidPauseFade = this.pausingFade && !el.paused;
    const token = this.playToken;
    this.rampIn(el, rampOpts);
    if (wasMidPauseFade) {
      this.startTimeUpdate();
      this.notifyPlayState(true);
      this.schedulePrebufferNext();
      return;
    }
    const result = el.play();
    if (result && typeof result.catch === "function") {
      result.catch((err: unknown) => {
        if (this.playToken !== token) return;
        const name = (err as { name?: string } | null)?.name;
        if (name === "AbortError") return;
        const state = usePlayerStore.getState();
        if (!state.isPlaying || state.isLoading) return;
        this.cancelFade();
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
    if (this.pausingFade && this.active) {
      this.cancelFade();
      this.pausingFade = false;
      try { this.active.el.pause(); } catch { /* ignore */ }
    }
    if (this.active && this.loaded) this.active.el.currentTime = target;
    else if (this.hasSource()) this.pendingSeek = target;
    state.setCurrentTime(target);
  }

  setVolume(volume: number) {
    this.lastVolume = volume;
    if (!this.active || this.pausingFade) return;
    const target = Math.max(0, Math.min(1, volume * this.sleepGain));
    if (!this.fadeFrame || target === 0) {
      this.active.el.volume = target;
    }
    if (target === 0 && this.fadingTail) {
      try { this.fadingTail.slot.el.volume = 0; } catch { /* ignore */ }
    }
  }

  setSleepGain(gain: number) {
    this.sleepGain = Math.max(0, Math.min(1, gain));
    if (!this.active || this.pausingFade) return;
    const target = Math.max(0, Math.min(1, this.lastVolume * this.sleepGain));
    if (!this.fadeFrame || target === 0) {
      this.active.el.volume = target;
    }
    if (target === 0 && this.fadingTail) {
      try { this.fadingTail.slot.el.volume = 0; } catch { /* ignore */ }
    }
  }

  setSpeed(speed: number) {
    this.lastSpeed = speed;
    if (this.active) this.active.el.playbackRate = speed;
  }

  private stopInternal() {
    this.pausingFade = false;
    this.cancelFade();
    this.disposeFadingTail();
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
      const effCf = effectiveCrossfadeSec(usePlayerStore.getState().crossfadeSec, d);
      const remaining = Number.isFinite(d) ? d - this.getCurrentTime() : 0;
      if (remaining > 0 && remaining <= Math.max(18, effCf + 8) * this.lastSpeed) this.prepareNext();
    }, 2000);

    let lastStoreUpdate = 0;
    const STORE_UPDATE_INTERVAL = 200;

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
          const now = this.nowMs();
          const preState = usePlayerStore.getState();
          const effCrossfade = effectiveCrossfadeSec(preState.crossfadeSec, duration);
          const remaining = Number.isFinite(duration) ? duration - time : 0;
          const prebufferWindow = Math.max(18, effCrossfade + 8) * this.lastSpeed;

          if (!this.isSeeking && now - lastStoreUpdate >= STORE_UPDATE_INTERVAL) {
            lastStoreUpdate = now;
            preState.setCurrentTime(time);
            if (remaining > 0 && remaining <= prebufferWindow) this.prepareNext();
          }

          const state = usePlayerStore.getState();
          const handoffThreshold =
            effCrossfade > 0 ? effCrossfade * this.lastSpeed : 0.06 * this.lastSpeed;
          if (
            this.standby &&
            !this.handingOff &&
            !this.isSeeking &&
            !state.isLoading &&
            state.isPlaying &&
            state.playMode !== "single" &&
            !state.sleepAtEndOfTrack &&
            Number.isFinite(duration) &&
            remaining <= handoffThreshold &&
            this.standby.ready &&
            playbackStep(state, 1, true)?.song === this.candidate
          ) {
            this.handingOff = true;
            this.pendingCrossfadeMs = effCrossfade > 0 ? effCrossfade * 1000 : 85;
            this.pendingCrossfadeAt = now;
            state.nextSong();
          }
          // 统一有效歌词时间（含倍速自适应提前量与单曲偏移校准）
          const index = lyricIndex(
            state.lyrics,
            effectiveLyricTime(time, state.speed, state.lyricOffset),
            state.currentLyricIndex
          );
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
  if (state.enabled !== prev.enabled || state.loudnessNorm !== prev.loudnessNorm) {
    if (state.enabled || state.loudnessNorm) {
      void audioPlayer.enableEQNow();
    } else {
      updateAudioDSP(false, false);
      audioPlayer.stopEQWatchdog();
    }
  } else if (state.bands !== prev.bands) {
    applyBands(state.bands);
  }
});
