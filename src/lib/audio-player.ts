"use client";

import { getSongUrl, prefetchSongUrl } from "./api";
import { lyricIndex } from "./lyric-time";
import { songKey } from "./song-list";
import { playbackStep } from "./playback-order";
import { Howl } from "howler";
import { usePlayerStore } from "./store";
import { useToastStore } from "./toast-store";
import { useEQStore } from "./eq-store";
import { setupEQForHowl, setEQBypass, applyBands, getAnalyser } from "./equalizer";
import { installHowlerCorsHook, setPendingCors, probeCors } from "./howler-cors";
import { logError } from "./logger";

type SongStartCallback = (howl: Howl) => void;

// 全局单例音频播放器
class AudioPlayer {
  private static instance: AudioPlayer;
  private sound: Howl | null = null;
  private animFrame: number = 0;
  private isUpdating = false;
  private standby?: { url: string; sound: Howl };
  private candidate?: ReturnType<typeof usePlayerStore.getState>["currentSong"];
  private handingOff = false;
  private backgroundCheck?: ReturnType<typeof setInterval>;
  private preparedFor?: ReturnType<typeof usePlayerStore.getState>;

  private discardStandby() {
    this.preparedFor = undefined;
    this.candidate = undefined;
    this.standby?.sound.unload();
    this.standby = undefined;
  }

  private prepareNext() {
    const state = usePlayerStore.getState();
    if (!state.isPlaying || state.isLoading || state.sleepAtEndOfTrack || state.playMode !== "list"
      || useEQStore.getState().enabled || (navigator as Navigator & { connection?: { saveData: boolean } }).connection?.saveData) {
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
      if (!url || token !== this.playToken || this.candidate !== track || !this.sound?.playing()) return;
      const sound = new Howl({
        src: [url], html5: true, preload: true, volume: 0,
        onloaderror: () => {
          if (this.standby?.sound === sound) {
            sound.unload();
            this.standby = undefined;
          }
        },
      });
      this.standby = { url, sound };
    }).catch(() => {});
  }

  private endTimeout: ReturnType<typeof setTimeout> | null = null;

  // 歌曲切换通知（供可视化器等模块重新绑定音频元素）
  private songStartCallbacks: Set<SongStartCallback> = new Set();
  // 加载彻底失败（自动重试仍失败）回调：上层据此绕过缓存重新取址恢复。
  // 回调返回 true 表示上层接管（底层不再提示）；false/无监听 → 底层走默认提示
  private loadFailCallbacks: Set<(url: string, position: number) => boolean> = new Set();
  // 拖拽进度条时暂停 rAF 时间更新，防止滑块抽搐
  private isSeeking = false;

  // EQ 静音看门狗：跨域音频未带 crossOrigin 时接 Web Audio 会输出静音，需检测并回退
  private eqWatchdog: ReturnType<typeof setInterval> | null = null;
  private eqSilentCount = 0;

  // 当前播放参数（供 EQ 回退时原地重建播放）
  private lastUrl = "";
  private lastVolume = 0.8;
  private sleepGain = 1;
  private lastSpeed = 1;
  private pendingSeek = 0;

  // 起播失败自动重试：弱网/上游抖动时同一地址延后重载一次（有界，不循环）。
  // playToken 令牌防止重试落地前用户已切歌；loadRetryCount 保证最多重试一次。
  private playToken = 0;
  private loadRetryCount = 0;

  private constructor() {}

  static getInstance(): AudioPlayer {
    if (!AudioPlayer.instance) {
      AudioPlayer.instance = new AudioPlayer();
    }
    return AudioPlayer.instance;
  }

  // 获取当前 Howl 实例
  getHowl(): Howl | null {
    return this.sound;
  }

  // 订阅新歌开始事件（切歌时触发，用于重新绑定 Web Audio 分析节点）
  onSongStart(cb: SongStartCallback): () => void {
    this.songStartCallbacks.add(cb);
    return () => {
      this.songStartCallbacks.delete(cb);
    };
  }

  private notifySongStart() {
    if (!this.sound) return;
    for (const cb of this.songStartCallbacks) {
      cb(this.sound);
    }
  }

  /** 订阅"加载彻底失败"事件（自动重试仍失败后触发一次，供上层重新取址恢复）。
   * position = 失败时的播放位置（秒）。回调返回 true 表示上层接管恢复 */
  onLoadFail(cb: (url: string, position: number) => boolean): () => void {
    this.loadFailCallbacks.add(cb);
    return () => this.loadFailCallbacks.delete(cb);
  }

  // EQ 探测期间还没有 Howl，但已经接到了新曲的播放请求，不能再触发一次恢复。
  hasSource() {
    return !!this.lastUrl;
  }

  canReplay(url: string) {
    return url === this.lastUrl && this.sound?.state() === "loaded";
  }

  private reset() {
    this.discardStandby();
    this.handingOff = false;
    this.playToken++;
    this.lastUrl = "";
    this.pendingSeek = 0;
    this.stopInternal();
  }

  async play(
    url: string,
    volume: number,
    speed: number,
    opts?: { startAt?: number; isRetry?: boolean }
  ) {
    const ready = this.standby?.url === url && this.standby.sound.state() === "loaded"
      && !useEQStore.getState().enabled && !opts?.isRetry ? this.standby.sound : null;
    if (ready) {
      this.standby = undefined;
      if (this.handingOff && this.sound?.playing()) {
        const tail = this.sound;
        this.sound = null;
        setTimeout(() => tail.unload(), 100);
      }
    }
    this.reset();
    const playToken = this.playToken;
    if (!opts?.isRetry) this.loadRetryCount = 0;

    this.lastUrl = url;
    this.lastVolume = volume;
    this.lastSpeed = speed;
    this.pendingSeek = opts?.startAt ?? 0;

    // EQ 开启时：先探测音源是否允许跨域，允许才用带 crossOrigin 的元素加载并接入 Web Audio。
    // 不支持跨域的音源若硬加 crossOrigin 会直接加载失败，因此这种情况跳过 EQ、保持原生播放。
    const eqEnabled = useEQStore.getState().enabled;
    let useCors = false;
    if (eqEnabled) {
      installHowlerCorsHook();
      useCors = await probeCors(url);
      // 竞态防护：await 期间若用户切歌，playToken 已变，本次播放作废
      if (this.playToken !== playToken) return;
      setPendingCors(useCors);
      if (!useCors) {
        try {
          useToastStore
            .getState()
            .showToast("当前音源不支持均衡器，已按原音质播放", "warning");
        } catch { /* ignore */ }
      }
    } else {
      setPendingCors(false);
    }

    // Howler 的事件采用异步分发，卸载后仍可能收到旧音频的回调。
    const isCurrent = () => this.playToken === playToken;
    let prefetched = false;
    try {
      const options = {
        src: [url],
        html5: true,
        volume: this.lastVolume * this.sleepGain,
        rate: this.lastSpeed,
        onplay: () => {
          if (!isCurrent()) return;
          if (!usePlayerStore.getState().isPlaying) {
            this.pause();
            return;
          }
          this.startTimeUpdate();
          this.notifySongStart();
          // 让当前音频先起播，顺序模式只预取一首的地址，临近曲尾才缓冲音频。
          const state = usePlayerStore.getState();
          if (!prefetched && state.playMode === "list" && !state.sleepAtEndOfTrack) {
            prefetched = true;
            const explicit = state.queue.length > 1;
            const list = explicit ? state.queue : state.sourceList;
            const index = explicit ? state.queueIndex : state.sourceIndex;
            for (let i = 1; index >= 0 && i < list.length; i++) {
              if (!explicit && index + i >= list.length) break;
              const track = list[(index + i) % list.length];
              if (track.fee === 1 || state.blacklist.includes(track.id)) continue;
              prefetchSongUrl(track);
              break;
            }
          }
          if (useCors) this.setupEQ();
        },
        onload: () => {
          if (!isCurrent()) return;
          const d = this.sound?.duration() || 0;
          const state = usePlayerStore.getState();
          if (Number.isFinite(d) && d > 0) state.setDuration(d);
          const meta = state.currentSong;
          state.setTrialClip(!!meta?.duration && d > 0 && d < (meta.duration / 1000) * 0.9);
          // 先定位再起播，避免续播时漏出开头的音频；试听片段可能比保存的进度短。
          if (this.pendingSeek > 0) {
            const target = d > 0 && this.pendingSeek >= d ? 0 : this.pendingSeek;
            this.pendingSeek = 0;
            this.seek(target);
          }
          // 只在这里按最新意图起播。加载时点暂停、切音质、重试都不提前排队 play()。
          if (state.isPlaying) this.resume();
        },
        onpause: () => {
          if (isCurrent() && !this.sound?.playing()) this.stopTimeUpdate();
        },
        onseek: () => {
          // Howler 在播放中 seek 会异步恢复，期间用户可能已暂停。
          if (isCurrent() && !usePlayerStore.getState().isPlaying) this.pause();
        },
        onend: () => {
          if (!isCurrent()) return;
          this.stopTimeUpdate();
          const current = usePlayerStore.getState();
          if (this.standby?.sound.state() === "loaded" && current.isPlaying && !current.isLoading
            && !current.sleepAtEndOfTrack && current.playMode === "list" && !this.sound?.playing()
            && playbackStep(current, 1, true)?.song === this.candidate) {
            current.nextSong();
            return;
          }
          this.endTimeout = setTimeout(() => {
            this.endTimeout = null;
            const state = usePlayerStore.getState();
            if (!isCurrent() || !state.isPlaying || state.isLoading || this.sound?.playing()) return;
            if (state.sleepAtEndOfTrack) {
              state.setSleepAtEndOfTrack(false);
              state.setPlaying(false);
              state.setCurrentTime(0);
              return;
            }
            if (state.playMode === "single" && state.currentSong && !state.blacklist.includes(state.currentSong.id)) this.replay();
            else state.nextSong(true);
          }, this.standby ? 0 : 100);
        },
        onplayerror: (_id, err) => {
          if (!isCurrent()) return;
          const state = usePlayerStore.getState();
          if (!state.isPlaying || state.isLoading) return;
          logError("Audio play error:", err);
          this.stopTimeUpdate();
          state.setPlaying(false);
          useToastStore.getState().showToast("播放未能启动，请点击播放重试", "warning");
        },
        onloaderror: (_id, err: unknown) => {
          if (!isCurrent()) return;
          logError("Audio load error:", err);
          const pos = this.pendingSeek || this.getCurrentTime();
          // 同一地址最多重载一次。延迟期间的音量、倍速、暂停操作继续有效。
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
        },
      } satisfies ConstructorParameters<typeof Howl>[0];
      if (ready) {
        this.sound = ready;
        ready.off("loaderror");
        ready.on("play", options.onplay).on("pause", options.onpause).on("seek", options.onseek)
          .on("end", options.onend).on("playerror", options.onplayerror).on("loaderror", options.onloaderror);
        ready.volume(options.volume);
        ready.rate(options.rate);
        options.onload();
      } else {
        this.sound = new Howl(options);
      }
    } finally {
      // 元素已创建，恢复默认（后续非 EQ 加载不受影响）
      setPendingCors(false);
    }
  }

  // ===== EQ 接入 =====

  private setupEQ(): boolean {
    if (!this.sound) return false;
    const { enabled, bands } = useEQStore.getState();
    // EQ 关 → 建零增益透传图（频谱可视化仍可用）；EQ 开 → 应用频段 + 启动静音看门狗
    const ok = setupEQForHowl(this.sound, bands, enabled);
    if (ok && enabled) {
      this.startEQWatchdog();
    }
    return ok;
  }

  /**
   * 播放中途打开 EQ 时调用。
   * 当前音频元素若是普通加载的（没带 crossOrigin），直接接入 Web Audio 会永久静音，
   * 因此改为：先探测音源是否支持跨域 → 支持则按跨域重新加载当前歌曲再接入 EQ。
   */
  async enableEQNow() {
    const url = this.lastUrl;
    if (!this.sound || !url) return;

    // 元素已带跨域属性 → 直接接入
    if (this.setupEQ()) return;

    const token = this.playToken;
    const ok = await probeCors(url);
    if (this.playToken !== token || !useEQStore.getState().enabled) return;
    if (!ok) {
      // 音源不支持跨域：EQ 无法作用于它，关掉开关并告知，避免"开了没效果"
      useEQStore.setState({ enabled: false });
      try {
        localStorage.setItem("flowsound_eq_enabled", "0");
      } catch { /* ignore */ }
      try {
        useToastStore
          .getState()
          .showToast("当前音源不支持均衡器，已关闭均衡器", "warning");
      } catch { /* ignore */ }
      return;
    }

    // 重新加载当前歌曲：play() 会带上 crossOrigin 并接入 EQ，同时恢复播放进度
    this.restartCurrent();
  }

  // 静音看门狗：EQ 接入后若持续 2 秒无频谱输出（但确实在播放），
  // 判定音源异常，自动关闭 EQ 并原地重建直连播放。
  private startEQWatchdog() {
    this.stopEQWatchdog();
    this.eqSilentCount = 0;
    this.eqWatchdog = setInterval(() => {
      const howl = this.sound;
      const analyser = getAnalyser();
      if (!howl || !analyser) return;
      // 静音/极低音量/音量渐弱时不判定，避免误伤
      if (this.lastVolume * this.sleepGain < 0.01) {
        this.eqSilentCount = 0;
        return;
      }
      if (!howl.playing()) {
        this.eqSilentCount = 0;
        return;
      }
      const buf = new Uint8Array(analyser.frequencyBinCount);
      analyser.getByteFrequencyData(buf);
      let hasSignal = false;
      for (let i = 0; i < buf.length; i++) {
        if (buf[i] > 0) {
          hasSignal = true;
          break;
        }
      }
      if (hasSignal) {
        this.eqSilentCount = 0;
        return;
      }
      this.eqSilentCount++;
      if (this.eqSilentCount >= 4) {
        this.stopEQWatchdog();
        useEQStore.setState({ enabled: false });
        try {
          localStorage.setItem("flowsound_eq_enabled", "0");
        } catch { /* ignore */ }
        try {
          useToastStore
            .getState()
            .showToast("当前音源不支持均衡器，已自动关闭", "warning");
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

  // 原地重建当前播放（用于 EQ 静音回退：新元素不再走 Web Audio，声音恢复）
  restartCurrent() {
    const url = this.lastUrl;
    if (!url || !this.sound) return;
    const pos = this.sound.seek();
    void this.play(url, this.lastVolume, this.lastSpeed, {
      startAt: typeof pos === "number" && Number.isFinite(pos) ? pos : 0,
    });
  }

  /** 当前播放进度（秒），供切换音质等场景保留位置 */
  getCurrentTime(): number {
    if (!this.sound) return 0;
    const t = this.sound.seek();
    return typeof t === "number" && !isNaN(t) ? t : 0;
  }

  /** 用新的音频地址重新加载当前歌曲，读取当前播放进度，不回退到取址前。 */
  reloadAtPosition(url: string) {
    if (!this.hasSource()) return;
    void this.play(url, this.lastVolume, this.lastSpeed, {
      startAt: this.pendingSeek || this.getCurrentTime(),
    });
  }

  replay() {
    if (!this.sound) return;
    const playing = this.sound.playing();
    this.seek(0);
    usePlayerStore.getState().setCurrentLyricIndex(-1);
    // 正在播放时 Howler 的 seek 会自己恢复播放，重复 play 会创建第二条音轨。
    if (!playing) this.resume();
  }

  // ===== 基础控制 =====

  // 暂停
  pause() {
    this.discardStandby();
    this.handingOff = false;
    if (this.endTimeout) {
      clearTimeout(this.endTimeout);
      this.endTimeout = null;
    }
    if (this.sound && this.sound.playing()) {
      this.sound.pause();
    }
    this.stopTimeUpdate();
  }

  // 继续播放
  resume() {
    if (this.sound?.state() === "loaded" && !this.sound.playing()) {
      this.sound.play();
    }
  }

  // 设置拖拽状态（进度条拖动时暂停 rAF 时间更新，防止抽搐）
  setSeeking(seeking: boolean) {
    this.isSeeking = seeking;
  }

  // 跳转
  seek(time: number) {
    const state = usePlayerStore.getState();
    if (!state.currentSong || !Number.isFinite(time)) return;
    const target = Math.max(0, Math.min(time, state.duration || Infinity));
    if (this.sound?.state() === "loaded") this.sound.seek(target);
    else if (this.hasSource()) this.pendingSeek = target;
    // 刷新恢复的暂停现场没有 Howl，也应允许拖动进度后再起播。
    state.setCurrentTime(target);
  }

  // 设置音量
  setVolume(volume: number) {
    this.lastVolume = volume;
    this.sound?.volume(volume * this.sleepGain);
  }

  // 睡眠渐弱只改变本次输出增益，不写入用户音量偏好。
  setSleepGain(gain: number) {
    this.sleepGain = Math.max(0, Math.min(1, gain));
    this.sound?.volume(this.lastVolume * this.sleepGain);
  }

  // 设置倍速
  setSpeed(speed: number) {
    this.lastSpeed = speed;
    this.sound?.rate(speed);
  }

  // 停止内部
  private stopInternal() {
    this.stopEQWatchdog();
    if (this.endTimeout) {
      clearTimeout(this.endTimeout);
      this.endTimeout = null;
    }
    this.stopTimeUpdate();
    if (this.sound) {
      this.sound.unload();
      this.sound = null;
    }
  }

  // 开始时间更新循环
  private startTimeUpdate() {
    if (this.isUpdating) return;
    this.isUpdating = true;
    // 最小化到托盘后 rAF 会停，保持低频缓冲检查，曲终由 onend 接管。
    this.backgroundCheck = setInterval(() => {
      if (!document.hidden || !this.sound?.playing()) return;
      const remaining = this.sound.duration() - this.getCurrentTime();
      if (remaining > 0 && remaining <= 18 * this.lastSpeed) this.prepareNext();
    }, 2000);

    let lastStoreUpdate = 0;
    const STORE_UPDATE_INTERVAL = 250; // 每 250ms 更新一次 UI 状态，减少重渲染

    const update = () => {
      if (!this.sound || !this.isUpdating) {
        this.isUpdating = false;
        return;
      }

      try {
        const time = this.sound.seek();
        if (typeof time === "number" && !isNaN(time)) {
          const now = performance.now();

          // 用户拖动进度条时暂停时间更新，防止滑块抽搐
          // 同时限流 UI 更新到 250ms 间隔，避免每秒 60 次 Zustand 重渲染导致页面卡顿
          if (!this.isSeeking && now - lastStoreUpdate >= STORE_UPDATE_INTERVAL) {
            lastStoreUpdate = now;
            usePlayerStore.getState().setCurrentTime(time);
            const remaining = this.sound.duration() - time;
            if (remaining > 0 && remaining <= 18 * this.lastSpeed) this.prepareNext();
            else if (this.candidate) this.discardStandby();
          }

          const state = usePlayerStore.getState();
          // 预留浏览器调度时间。旧音轨自然播完，已解码的下一轨接管。
          if (this.standby && !this.handingOff && !this.isSeeking && !state.isLoading && state.isPlaying
            && state.playMode === "list" && !state.sleepAtEndOfTrack && !useEQStore.getState().enabled
            && this.sound.duration() - time <= .045 * this.lastSpeed && this.standby.sound.state() === "loaded"
            && playbackStep(state, 1, true)?.song === this.candidate) {
            this.handingOff = true;
            state.nextSong();
          }
          const index = lyricIndex(state.lyrics, time, state.currentLyricIndex);
          if (index !== state.currentLyricIndex) state.setCurrentLyricIndex(index);
        }
      } catch {
        // ignore seek errors
      }

      this.animFrame = requestAnimationFrame(update);
    };

    this.animFrame = requestAnimationFrame(update);
  }

  // 停止时间更新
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

// EQ store 订阅：开关切换时对当前歌曲立即生效，频段变化实时应用
useEQStore.subscribe((state, prev) => {
  if (state.enabled !== prev.enabled) {
    if (state.enabled) {
      audioPlayer.enableEQNow();
    } else {
      setEQBypass(true);
      audioPlayer.stopEQWatchdog();
    }
  } else if (state.bands !== prev.bands) {
    applyBands(state.bands);
  }
});
