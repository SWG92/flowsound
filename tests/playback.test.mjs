import test, { beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import "./register-ts.mjs";

// 最小 HTMLAudioElement 替身：无第三方音频池依赖，可按需触发事件以复现延迟回调与重试。
class MockAudio {
  src = "";
  preload = "auto";
  crossOrigin = null;
  volume = 1;
  playbackRate = 1;
  currentTime = 0;
  duration = 180;
  paused = true;
  ended = false;
  plays = 0;
  error = null;
  listeners = new Map();
  onloadedmetadata = null;
  onerror = null;

  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
  }
  removeEventListener(type, fn) {
    this.listeners.get(type)?.delete(fn);
  }
  emit(type) {
    for (const fn of [...(this.listeners.get(type) ?? [])]) fn();
    if (type === "loadedmetadata") this.onloadedmetadata?.();
    if (type === "error") this.onerror?.();
  }
  load() {}
  removeAttribute(name) { if (name === "src") this.src = ""; }
  play() {
    this.plays++;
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
globalThis.Audio = MockAudio;

const song = (id) => ({
  id, name: `歌曲${id}`, artists: [{ id: 3, name: "歌手" }], duration: 200000,
  album: { id: 2, name: "专辑", picUrl: "" },
});
const saved = new Map([
  ["flowsound_pb_static", JSON.stringify({
    currentSong: { ...song(1), url: "expired" }, queue: [null, song(2), song(1)], queueIndex: 5,
  })],
  ["flowsound_pb_live", JSON.stringify({ songKey: "qq:1", currentTime: 82, duration: 180 })],
  ["flowsound_favorite_songs", "null"],
  ["flowsound_audio_quality", '"missing"'],
  ["flowsound_play_mode", '"broken"'],
  ["flowsound_volume", "-1"],
]);
globalThis.window = { location: { origin: "http://localhost" } };
Object.defineProperty(globalThis, "localStorage", { value: {
  getItem: (key) => saved.get(key) ?? null,
  setItem: (key, value) => saved.set(key, value),
  removeItem: (key) => saved.delete(key),
} });
const { usePlayerStore, flushPlaybackSnapshot } = await import("@/lib/store");
const { audioPlayer } = await import("@/lib/audio-player");
const { clearApiCache } = await import("@/lib/api");
const state = usePlayerStore.getState;
const requests = [];
let respond;
globalThis.fetch = async (url) => {
  const p = Object.fromEntries(new URL(url).searchParams);
  requests.push(p);
  const data = await respond(p);
  return { ok: true, json: async () => data };
};

function success({ fn, id }) {
  if (fn === "song/url") return { url: `https://example.test/${id}.mp3` };
  if (fn === "lyric") return [{ time: 1, text: id }];
  return { songs: [] };
}

beforeEach((t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  clearApiCache();
  requests.length = 0;
  respond = success;
  usePlayerStore.setState(usePlayerStore.getInitialState());
});
afterEach(() => flushPlaybackSnapshot());

test("启动时修正损坏的队列和收藏，并忽略另一首歌的进度", () => {
  assert.deepEqual(state().favorites, []);
  assert.equal(state().audioQuality, "high");
  assert.equal(state().playMode, "list");
  assert.equal(state().volume, 0.8);
  assert.equal(state().queueIndex, 1);
  assert.equal(state().isPlaying, false);
  assert.equal(state().currentTime, 0);
  audioPlayer.seek(54);
  assert.equal(state().currentTime, 54);
});

test("慢歌词不阻塞出声，上一首的延迟歌词不能覆盖当前曲", async () => {
  const slow = Promise.withResolvers();
  respond = (p) => p.fn === "lyric" && p.id === "1" ? slow.promise : success(p);
  const first = state().playSong(song(1), [song(1)]);
  await setImmediate();
  assert.equal(state().isPlaying, true);
  assert.equal(state().isLoading, false);
  await state().playSong(song(2), [song(2)]);
  slow.resolve([{ time: 1, text: "迟到" }]);
  await first;
  await setImmediate();
  assert.equal(state().lyrics[0].text, "2");
});

test("暂停或再次点歌会阻止旧请求继续跨平台取址", async () => {
  const slow = Promise.withResolvers();
  respond = (p) => p.id === "2" ? slow.promise : success(p);
  const obsolete = state().playSong(song(2), [song(2)]);
  state().setPlaying(false);
  slow.resolve({ url: "" });
  await obsolete;
  assert.equal(state().isPlaying, false);
  assert.equal(state().isLoading, false);
  assert.equal(requests.length, 1);
});

test("回退取址跳过同名翻唱，歌词跟随实际匹配到的原生 ID", async () => {
  const source = { ...song(1), platform: "qq", platformId: "original" };
  respond = (p) => {
    if (p.id === "original") return { url: "" };
    if (p.fn === "search") return { songs: [
      { ...song(1), id: 8, artists: [{ name: "其他歌手" }] },
      { ...song(1), id: 9 },
    ] };
    return success(p);
  };
  await state().playSong(source, [source]);
  await setImmediate();
  assert.equal(state().currentSong.id, 1);
  assert.match(state().currentSong.url, /9\.mp3$/);
  assert.equal(state().lyrics[0].text, "9");
});

test("重取地址失败后只遍历一轮且跳过 VIP，不污染原队列", async () => {
  respond = (p) => p.fn === "search" ? { songs: [] } : { url: "" };
  const queue = [song(3), { ...song(4), fee: 1 }, song(5)];
  await state().playSong(queue[0], queue, queue, { freshUrl: true });
  assert.deepEqual(requests.filter((p) => p.fn === "song/url").map((p) => p.id), ["3", "5"]);
  assert.equal(state().currentSong.id, 1);
  assert.equal(state().isPlaying, false);
  assert.equal(state().isLoading, false);
});

test("所有平台均无法访问时停止逐首请求", async () => {
  respond = () => { throw new TypeError("offline"); };
  const queue = Array.from({ length: 100 }, (_, i) => song(i + 1));
  await state().playSong(queue[0], queue, queue);
  assert.equal(requests.length, 3);
  assert.equal(state().isLoading, false);
});

test("将前面的歌插到下一首后仍指向当前曲，且不重复插入自己", async () => {
  const queue = [1, 2, 3, 4].map(song);
  await state().playSong(queue[2], queue);
  state().playNext(queue[0]);
  state().playNext(queue[2]);
  assert.deepEqual(state().queue.map((s) => s.id), [2, 3, 1, 4]);
  assert.equal(state().queueIndex, 1);
});

test("随机播放首轮不重复、优先播指定下一首，上一首按实际顺序返回", async () => {
  const queue = [1, 2, 3, 4, 5].map(song);
  const played = [3];
  state().setPlayMode("shuffle");
  await state().playSong(queue[2], queue, queue);
  state().playNext(queue[1]);
  for (let i = 1; i < queue.length; i++) {
    state().nextSong();
    await setImmediate();
    played.push(state().currentSong.id);
  }
  assert.equal(played[1], 2);
  assert.equal(new Set(played).size, queue.length);
  state().prevSong();
  await setImmediate();
  assert.equal(state().currentSong.id, played.at(-2));
});

test("随机点播沿来源列表走完一轮，跳过会员曲且不扩展队列", async () => {
  const source = [song(1), { ...song(2), fee: 1 }, song(3), song(4)];
  state().setPlayMode("shuffle");
  await state().playSong(source[0], [source[0]], source);
  const played = [1];
  for (let i = 0; i < 2; i++) {
    state().nextSong();
    await setImmediate();
    played.push(state().currentSong.id);
  }
  assert.deepEqual(played.sort(), [1, 3, 4]);
  assert.equal(state().queue.length, 1);
});

test("连续倍速更新时定期记录最新进度，退出时保存最后一次修改", async (t) => {
  await state().playSong(song(4), [song(4)]);
  state().setCurrentTime(1);
  t.mock.timers.tick(500);
  state().setCurrentTime(2);
  t.mock.timers.tick(500);
  assert.equal(JSON.parse(saved.get("flowsound_pb_live")).currentTime, 2);
  state().setCurrentTime(41);
  state().setVolume(0.2);
  flushPlaybackSnapshot();
  assert.equal(JSON.parse(saved.get("flowsound_pb_live")).currentTime, 41);
  assert.equal(saved.get("flowsound_volume"), "0.2");
});

test("卸载后的延迟事件不影响新曲，加载中暂停并无声定位", async (t) => {
  state().setPlaying(true);
  await audioPlayer.play("a", 1, 1, { startAt: 33 });
  const old = audioPlayer.getAudioElement();
  await audioPlayer.play("b", 1, 1, { startAt: 15 });
  old.emit("ended");
  old.emit("error");
  t.mock.timers.tick(1000);
  assert.equal(state().isPlaying, true);
  assert.equal(state().isLoading, false);
  state().setPlaying(false);
  const current = audioPlayer.getAudioElement();
  current.emit("loadedmetadata");
  assert.equal(current.plays, 0);
  assert.equal(current.currentTime, 15);
  state().setPlaying(true);
  audioPlayer.resume();
  audioPlayer.replay();
  assert.equal(current.plays, 1);
  assert.equal(current.currentTime, 0);
});

test("音频加载重试保留暂停、进度和用户最新的音量及倍速", async (t) => {
  state().setPlaying(true);
  await audioPlayer.play("a", 0.9, 1, { startAt: 10 });
  audioPlayer.getAudioElement().emit("error");
  state().setPlaying(false);
  audioPlayer.setVolume(0.2);
  audioPlayer.setSpeed(1.5);
  t.mock.timers.tick(600);
  const retry = audioPlayer.getAudioElement();
  retry.emit("loadedmetadata");
  assert.equal(retry.plays, 0);
  assert.equal(retry.currentTime, 10);
  assert.equal(retry.volume, 0.2);
  assert.equal(retry.playbackRate, 1.5);
});

test("点播续播跳过无地址、会员和中途拉黑的歌曲，保留单曲队列和来源索引", async () => {
  const source = [song(1), song(2), { ...song(3), fee: 1 }, song(4), song(5)];
  respond = (p) => p.fn === "song/url" && p.id === "2" ? { url: "" } : success(p);
  await state().playSong(source[0], [source[0]], source);
  usePlayerStore.setState({ blacklist: [4] });
  state().nextSong(true);
  await setImmediate();
  assert.deepEqual(requests.filter((p) => p.fn === "song/url").map((p) => p.id), ["1", "2", "5"]);
  assert.deepEqual(state().queue.map((s) => s.id), [5]);
  assert.equal(state().sourceIndex, 4);
  state().prevSong();
  await setImmediate();
  assert.equal(state().currentSong.id, 1);
});

test("已排队后再拉黑，顺序与随机均跳过，单曲循环不会重播拉黑曲", async () => {
  const queue = [1, 2, 3].map(song);
  await state().playSong(queue[0], queue, queue);
  usePlayerStore.setState({ blacklist: [2] });
  state().nextSong();
  await setImmediate();
  assert.equal(state().currentSong.id, 3);
  state().setPlayMode("shuffle");
  state().nextSong();
  await setImmediate();
  assert.equal(state().currentSong.id, 1);
  usePlayerStore.setState({ blacklist: [1, 2, 3] });
  state().setPlayMode("single");
  state().nextSong(true);
  await setImmediate();
  assert.equal(state().isPlaying, false);
});

test("收藏保留另一窗口刚写入的歌曲，拒绝写入时不会误亮收藏", (t) => {
  const key = "flowsound_favorite_songs";
  saved.set(key, JSON.stringify([song(2)]));
  state().toggleFavorite({ ...song(1), url: "temporary" });
  assert.deepEqual(state().favorites, [2, 1]);
  assert.deepEqual(JSON.parse(saved.get(key)), [song(2), song(1)]);
  t.mock.method(localStorage, "setItem", () => { throw new Error("quota exceeded"); });
  state().toggleFavorite(song(3));
  assert.deepEqual(state().favorites, [2, 1]);
  saved.delete(key);
});

test("切换音源保留暂停进度、歌曲身份、队列与计数，排除时长不匹配版本", async (t) => {
  globalThis.Audio = class {
    duration = 200;
    set src(_value) { queueMicrotask(() => this.onloadedmetadata?.()); }
    removeAttribute() {}
    load() {}
  };
  t.after(() => { globalThis.Audio = MockAudio; });
  const queue = [song(1), song(2)];
  await state().playSong(queue[0], queue, queue);
  state().setPlaying(false);
  state().setCurrentTime(17);
  const counts = state().playCounts;
  respond = (p) => p.fn === "search" ? { songs: [
    { ...song(1), id: 5, duration: 90000 }, { ...song(1), id: 6, platformId: "newMid" }
  ] } : success(p);
  await state().switchSource("qq");
  await setImmediate();
  assert.equal(state().currentSong.id, 1);
  assert.equal(state().audioSource.platformId, "newMid");
  assert.equal(state().currentTime, 17);
  assert.equal(state().isPlaying, false);
  assert.equal(state().queue, queue);
  assert.equal(state().playCounts, counts);
  assert.equal(state().lyrics[0].text, "newMid");
});

test("换源无匹配或取消时保留原音轨，切歌后旧的换源结果失效", async () => {
  await state().playSong(song(1), [song(1)]);
  const original = state().currentSong;
  await state().switchSource("qq");
  assert.equal(state().currentSong, original);
  const pending = Promise.withResolvers();
  respond = (p) => p.fn === "search" ? pending.promise : success(p);
  const switchA = state().switchSource("kugou");
  await state().switchSource(null);
  assert.equal(state().switchingSource, null);
  const switchB = state().switchSource("kugou");
  await state().playSong(song(2), [song(2)]);
  pending.resolve({ songs: [{ ...song(1), id: 6 }] });
  await Promise.all([switchA, switchB]);
  assert.equal(state().currentSong.id, 2);
  assert.equal(state().audioSource.id, 2);
});

test("清空队列后结束播放不会继续原歌单", async () => {
  const queue = [song(1), song(2)];
  await state().playSong(queue[0], queue, queue);
  state().clearQueue();
  state().nextSong(true);
  await setImmediate();
  assert.equal(state().currentSong.id, 1);
  assert.equal(state().isPlaying, false);
  assert.deepEqual(state().sourceList, []);
});

test("批量追加不打断当前播放，跳过重复、屏蔽和付费曲目", () => {
  usePlayerStore.setState({ blacklist: [4], currentTime: 52, isPlaying: true });
  assert.equal(state().appendQueue([song(1), song(3), song(3), song(4), { ...song(5), fee: 1 }]), 1);
  assert.deepEqual(state().queue.map((s) => s.id), [2, 1, 3]);
  assert.equal(state().queueIndex, 1);
  assert.equal(state().currentSong.id, 1);
  assert.equal(state().currentTime, 52);
  assert.equal(state().isPlaying, true);
  assert.equal(state().appendQueue([song(3)]), 0);
});

test("移除队尾后自然结束不再把原歌单的曲目带回，快照只存一次队列", async () => {
  const list = [1, 2, 3].map(song);
  await state().playSong(list[1], list, list);
  flushPlaybackSnapshot();
  const snapshot = JSON.parse(saved.get("flowsound_pb_static"));
  assert.equal(snapshot.queue.length, 3);
  assert.deepEqual(snapshot.sourceList, []);
  state().removeFromQueue(2);
  state().nextSong(true);
  await setImmediate();
  assert.equal(state().currentSong.id, 1);
  assert.deepEqual(state().queue.map((s) => s.id), [1, 2]);
  state().removeFromQueue(1);
  state().nextSong(true);
  await setImmediate();
  assert.equal(state().isPlaying, false);
});

test("单曲循环允许手动上下切曲，播完仍重复当前曲", async () => {
  const list = [1, 2, 3].map(song);
  await state().playSong(list[0], list, list);
  state().setPlayMode("single");
  state().nextSong();
  await setImmediate();
  assert.equal(state().currentSong.id, 2);
  state().nextSong(true);
  await setImmediate();
  assert.equal(state().currentSong.id, 2);
  state().prevSong();
  await setImmediate();
  assert.equal(state().currentSong.id, 1);
});

test("睡眠渐弱独立于用户音量，渐弱中修改偏好、静音和恢复都生效", async () => {
  await audioPlayer.play("https://example.test/fade.mp3", 0.8, 1);
  const sound = audioPlayer.getAudioElement();
  audioPlayer.setSleepGain(0.5);
  assert.equal(sound.volume, 0.4);
  state().setVolume(0.25);
  audioPlayer.setVolume(state().volume);
  assert.equal(sound.volume, 0.125);
  state().toggleMute();
  assert.equal(state().volume, 0);
  state().toggleMute();
  assert.equal(state().volume, 0.25);
  audioPlayer.setSleepGain(1);
  assert.equal(sound.volume, 0.25);
});

test("主平台无地址时较快的匹配来源可以先起播，迟到结果不会覆盖", async () => {
  const slow = Promise.withResolvers();
  respond = (p) => {
    if (p.fn === "song/url" && p.platform === "netease") return { url: "" };
    if (p.fn === "search") return p.platform === "qq" ? slow.promise : { songs: [song(81)] };
    return success(p);
  };
  const play = state().playSong(song(81), [song(81)]);
  await setImmediate();
  assert.equal(state().audioSource?.platform, "kugou");
  slow.resolve({ songs: [song(81)] });
  await play;
  assert.equal(state().audioSource.platform, "kugou");
});

test("暂停中歌词延迟到达、倒退到前奏和重复时间戳均即时定位", () => {
  state().setCurrentTime(12);
  state().setLyrics([2, 5, 5, 10].map((time) => ({ time, text: String(time) })));
  assert.equal(state().currentLyricIndex, 3);
  audioPlayer.seek(5);
  assert.equal(state().currentLyricIndex, 2);
  audioPlayer.seek(0);
  assert.equal(state().currentLyricIndex, -1);
});

test("主音源长时间不返回，动态启动备用音源并忽略迟到的原平台", async (t) => {
  const slow = Promise.withResolvers();
  respond = p => {
    if (p.fn === "song/url" && p.platform === "netease") return slow.promise;
    if (p.fn === "search") return { songs: p.platform === "qq" ? [song(89)] : [] };
    return success(p);
  };
  const play = state().playSong(song(89), [song(89)]);
  await setImmediate();
  assert.equal(requests.filter(p => p.fn === "search").length, 0);
  t.mock.timers.tick(1200);
  await setImmediate();
  assert.equal(state().audioSource?.platform, "qq");
  slow.resolve({ url: "https://example.test/late.mp3" });
  await play;
  await setImmediate();
  assert.equal(state().audioSource?.platform, "qq");
});

test("增强歌词保留音节时间，普通歌词不带虚构的时间戳", async () => {
  const { parseLRC } = await import("@/lib/parse-lrc");
  const [first, second] = parseLRC("[00:01.00]<00:01.00>春<00:01.550>风\n[00:04.00]再见");
  assert.deepEqual(first.syllables, [{ text: "春", time: 1 }, { text: "风", time: 1.55 }]);
  assert.equal(first.text, "春风");
  assert.equal(second.syllables, undefined);
});

test("跨平台同数字 ID 歌曲的收藏、黑名单与播放次数互不冲突", async () => {
  const netease = song(77);
  const qq = { ...song(77), platform: "qq", platformId: "mid77" };
  saved.delete("flowsound_favorite_songs");
  saved.delete("flowsound_play_counts");
  state().toggleFavorite(netease);
  state().toggleFavorite(qq);
  assert.equal(state().favoriteSongs.length, 2);
  assert.equal(state().isFavorite(netease), true);
  assert.equal(state().isFavorite(qq), true);
  state().toggleFavorite(netease);
  assert.equal(state().isFavorite(netease), false);
  assert.equal(state().isFavorite(qq), true);

  usePlayerStore.setState({ blacklist: ["qq:mid77"] });
  const queue = [netease, qq, song(78)];
  await state().playSong(netease, queue, queue);
  state().nextSong();
  await setImmediate();
  assert.equal(state().currentSong.id, 78);
  assert.equal(state().playCounts["netease:77"], 1);
  assert.equal(state().playCounts["netease:78"], 1);
  saved.delete("flowsound_favorite_songs");
  saved.delete("flowsound_play_counts");
});
