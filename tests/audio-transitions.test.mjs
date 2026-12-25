import test from "node:test";
import assert from "node:assert/strict";
import "./register-ts.mjs";

const {
  clampCrossfadeSec,
  effectiveCrossfadeSec,
  equalPowerGain,
  softRampGain,
  interpolateAnchorLyricTime,
} = await import("@/lib/audio-transitions");

test("clampCrossfadeSec 严格钳制在 0..8 整数秒并处理非法输入", () => {
  assert.equal(clampCrossfadeSec(-5), 0);
  assert.equal(clampCrossfadeSec(-0.2), 0);
  assert.equal(clampCrossfadeSec(0), 0);
  assert.equal(clampCrossfadeSec(3), 3);
  assert.equal(clampCrossfadeSec(3.4), 3);
  assert.equal(clampCrossfadeSec(3.6), 4);
  assert.equal(clampCrossfadeSec(8), 8);
  assert.equal(clampCrossfadeSec(15), 8);
  assert.equal(clampCrossfadeSec("6"), 6);
  assert.equal(clampCrossfadeSec("bad"), 0);
  assert.equal(clampCrossfadeSec(undefined), 0);
  assert.equal(clampCrossfadeSec(null), 0);
  assert.equal(clampCrossfadeSec(true), 0);
  assert.equal(clampCrossfadeSec(Number.NaN), 0);
  assert.equal(clampCrossfadeSec(Number.POSITIVE_INFINITY), 0);
});

test("effectiveCrossfadeSec 启用短音频/音效片段保护（< max(12, sec * 2.5) 时自动退回 0）", () => {
  assert.equal(effectiveCrossfadeSec(0, 240), 0);
  assert.equal(effectiveCrossfadeSec(-2, 240), 0);
  assert.equal(effectiveCrossfadeSec(3, Number.NaN), 0);
  assert.equal(effectiveCrossfadeSec(3, Number.POSITIVE_INFINITY), 0);

  // 3s crossfade -> 阈值 max(12, 7.5) = 12s
  assert.equal(effectiveCrossfadeSec(3, 11.9), 0);
  assert.equal(effectiveCrossfadeSec(3, 12), 3);
  assert.equal(effectiveCrossfadeSec(3, 180), 3);

  // 6s crossfade -> 阈值 max(12, 15) = 15s
  assert.equal(effectiveCrossfadeSec(6, 14.9), 0);
  assert.equal(effectiveCrossfadeSec(6, 15), 6);

  // 8s crossfade -> 阈值 max(12, 20) = 20s
  assert.equal(effectiveCrossfadeSec(8, 19.5), 0);
  assert.equal(effectiveCrossfadeSec(8, 20), 8);
  assert.equal(effectiveCrossfadeSec(12, 25), 8);
});

test("equalPowerGain 在 0、0.5、1 及全区间保持恒定能量 fadeOut² + fadeIn² ≈ 1", () => {
  const start = equalPowerGain(0);
  assert.equal(start.fadeOut, 1);
  assert.equal(start.fadeIn, 0);

  const mid = equalPowerGain(0.5);
  assert.ok(Math.abs(mid.fadeOut - Math.SQRT1_2) < 1e-12);
  assert.ok(Math.abs(mid.fadeIn - Math.SQRT1_2) < 1e-12);
  assert.ok(Math.abs(mid.fadeOut ** 2 + mid.fadeIn ** 2 - 1) < 1e-12);

  const end = equalPowerGain(1);
  assert.equal(end.fadeOut, 0);
  assert.equal(end.fadeIn, 1);

  // 越界与任意采样点能量恒为 1
  assert.deepEqual(equalPowerGain(-1), { fadeOut: 1, fadeIn: 0 });
  assert.deepEqual(equalPowerGain(2), { fadeOut: 0, fadeIn: 1 });
  for (const p of [0.1, 0.25, 0.37, 0.68, 0.85, 0.99]) {
    const { fadeOut, fadeIn } = equalPowerGain(p);
    assert.ok(Math.abs(fadeOut ** 2 + fadeIn ** 2 - 1) < 1e-12);
  }
});

test("softRampGain 端点精确且区间单调平滑递增", () => {
  assert.equal(softRampGain(-0.5), 0);
  assert.equal(softRampGain(0), 0);
  assert.ok(Math.abs(softRampGain(0.5) - 0.5) < 1e-12);
  assert.equal(softRampGain(1), 1);
  assert.equal(softRampGain(1.5), 1);

  let prev = 0;
  for (let i = 1; i <= 20; i++) {
    const cur = softRampGain(i / 20);
    assert.ok(cur > prev, `expected softRampGain(${i / 20}) > ${prev}`);
    prev = cur;
  }
});

test("interpolateAnchorLyricTime 播放态按倍速推进，暂停态与异常时钟严格冻结", () => {
  // 正常 1x 播放推进 450ms
  assert.ok(Math.abs(interpolateAnchorLyricTime(10.0, 1000, 1450, true, 1) - 10.45) < 1e-9);
  // 1.5x 倍速播放推进 600ms -> +0.9s
  assert.ok(Math.abs(interpolateAnchorLyricTime(10.0, 1000, 1600, true, 1.5) - 10.9) < 1e-9);
  // 暂停态即使过去 5 秒也严格冻结在锚点时间
  assert.equal(interpolateAnchorLyricTime(12.34, 1000, 6000, false, 1.5), 12.34);
  // 负向时钟回拨不倒退
  assert.equal(interpolateAnchorLyricTime(8.5, 2000, 1800, true, 1), 8.5);
  // 缺失锚点优雅回退
  assert.equal(interpolateAnchorLyricTime(undefined, undefined, 2000, true, 1), 0);
  assert.equal(interpolateAnchorLyricTime(5.2, undefined, 2000, true, 1), 5.2);
});

test("AudioPlayer 180ms 柔和暂停、双按空格竞态恢复与单槽位尾音防泄漏验证", async () => {
  const created = [];
  class RafMockAudio {
    src = "";
    preload = "auto";
    crossOrigin = null;
    volume = 1;
    playbackRate = 1;
    currentTime = 0;
    duration = 180;
    readyState = 4;
    paused = true;
    ended = false;
    disposed = false;
    listeners = new Map();

    constructor() {
      created.push(this);
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) {
      this.listeners.get(type)?.delete(fn);
    }
    emit(type) {
      for (const fn of [...(this.listeners.get(type) ?? [])]) fn();
    }
    load() {}
    removeAttribute(name) {
      if (name === "src") {
        this.src = "";
        this.disposed = true;
      }
    }
    play() {
      this.paused = false;
      this.ended = false;
      this.emit("play");
      return Promise.resolve();
    }
    pause() {
      this.paused = true;
      this.emit("pause");
    }
  }

  let clock = 1000;
  let nextId = 1;
  const rafQueue = new Map();
  const prevAudio = globalThis.Audio;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCaf = globalThis.cancelAnimationFrame;
  const prevPerf = globalThis.performance;

  const saved = new Map();
  if (!globalThis.window) {
    globalThis.window = { location: { origin: "http://localhost" }, dispatchEvent() {} };
  }
  if (!globalThis.localStorage) {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (k) => saved.get(k) ?? null,
        setItem: (k, v) => saved.set(k, v),
        removeItem: (k) => saved.delete(k),
      },
    });
  }

  globalThis.Audio = RafMockAudio;
  Object.defineProperty(globalThis, "performance", {
    configurable: true,
    value: { now: () => clock },
  });
  globalThis.requestAnimationFrame = (cb) => {
    const id = nextId++;
    rafQueue.set(id, cb);
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => {
    rafQueue.delete(id);
  };

  const stepFrames = (deltaMs) => {
    clock += deltaMs;
    const pending = [...rafQueue.entries()];
    rafQueue.clear();
    for (const [, fn] of pending) fn(clock);
  };

  try {
    const { usePlayerStore } = await import("@/lib/store");
    const { audioPlayer } = await import("@/lib/audio-player");

    usePlayerStore.setState({ isPlaying: true, softFade: true, crossfadeSec: 3 });
    await audioPlayer.play("https://example.test/t1.mp3", 0.8, 1);
    const el1 = audioPlayer.getAudioElement();
    el1.emit("canplay");
    stepFrames(150);
    assert.equal(el1.paused, false);
    assert.ok(Math.abs(el1.volume - 0.8) < 1e-6);

    // 1. 触发柔和暂停：90ms 时仍处于渐隐中（el.paused 为 false，但对外 isPlaying() 立即为 false）
    usePlayerStore.setState({ isPlaying: false });
    audioPlayer.pause();
    assert.equal(audioPlayer.isPlaying(), false);
    assert.equal(el1.paused, false);
    stepFrames(90);
    assert.ok(el1.volume > 0.1 && el1.volume < 0.7);
    assert.equal(el1.paused, false);

    // 2. 在 180ms 内快速再按空格恢复播放：不得在 90ms 后误调 el.pause()，而是从当前音量平滑拉回 0.8
    usePlayerStore.setState({ isPlaying: true });
    audioPlayer.resume();
    assert.equal(audioPlayer.isPlaying(), true);
    stepFrames(120);
    assert.equal(el1.paused, false);
    stepFrames(150);
    assert.equal(el1.paused, false);
    assert.ok(Math.abs(el1.volume - 0.8) < 1e-6);

    // 3. 完整等待 180ms 暂停渐隐结束，应真正调用 el.pause() 且音量归 0
    usePlayerStore.setState({ isPlaying: false });
    audioPlayer.pause();
    stepFrames(200);
    assert.equal(el1.paused, true);
    assert.equal(el1.volume, 0);

    // 4. 恢复播放后再连续快速切两首歌：第一首尾音必须在切第三首时立即销毁，绝不同时存在 3 条音轨
    usePlayerStore.setState({ isPlaying: true });
    audioPlayer.resume();
    stepFrames(240);
    assert.equal(el1.paused, false);

    await audioPlayer.play("https://example.test/t2.mp3", 0.8, 1);
    const el2 = audioPlayer.getAudioElement();
    el2.emit("canplay");
    // 此时 el1 正在 160ms 微淡出尾音槽中，尚未销毁
    assert.equal(el1.disposed, false);

    // 50ms 后用户立刻再切第三首歌 -> el1 必须被立即销毁，仅保留 el2 作为唯一淡出尾音
    stepFrames(50);
    await audioPlayer.play("https://example.test/t3.mp3", 0.8, 1);
    const el3 = audioPlayer.getAudioElement();
    el3.emit("canplay");
    assert.equal(el1.disposed, true);
    assert.equal(el1.paused, true);
    assert.equal(el2.disposed, false);

    stepFrames(200);
    assert.equal(el2.disposed, true);
    assert.equal(el3.paused, false);

    usePlayerStore.setState({ isPlaying: false });
    audioPlayer.pause();
    stepFrames(200);
  } finally {
    globalThis.Audio = prevAudio;
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCaf;
    Object.defineProperty(globalThis, "performance", {
      configurable: true,
      value: prevPerf,
    });
  }
});
