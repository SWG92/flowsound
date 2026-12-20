import test, { beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import "./register-ts.mjs";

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
const saved = new Map();
globalThis.window = {
  location: { origin: "http://localhost" },
  dispatchEvent() {},
};
Object.defineProperty(globalThis, "localStorage", {
  value: {
    getItem: (k) => saved.get(k) ?? null,
    setItem: (k, v) => saved.set(k, v),
    removeItem: (k) => saved.delete(k),
  },
});

const { usePlayerStore, flushPlaybackSnapshot, clearDeadTracks, isTrackDead } = await import("@/lib/store");
const { clearMemoryCaches, parseNeteasePlaylistId, getCachedResolvedAudio } = await import("@/lib/backend");
const { isSongKey } = await import("@/lib/song-list");
const { RECOMMEND_PLAYLISTS } = await import("@/lib/constants");
const { ROAMING_GENRES } = await import("@/lib/roaming");
const { parseLRC } = await import("@/lib/parse-lrc");
const { getProductProfile } = await import("@/lib/product-line");
const { audioPlayer } = await import("@/lib/audio-player");
const state = usePlayerStore.getState;

const song = (id, extra = {}) => ({
  id,
  name: `歌曲${id}`,
  artists: [{ id: 1, name: "测试歌手" }],
  album: { id: 1, name: "测试专辑", picUrl: "" },
  duration: 180000,
  platform: "netease",
  platformId: String(id),
  ...extra,
});

let respond;
globalThis.fetch = async (url) => {
  const p = Object.fromEntries(new URL(url, "http://localhost").searchParams);
  const data = await respond(p);
  return { ok: true, json: async () => data };
};

beforeEach((t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  saved.clear();
  clearDeadTracks();
  clearMemoryCaches();
  respond = ({ fn, id }) => {
    if (fn === "song/url") return { data: [{ url: `https://example.test/${id}.mp3` }] };
    if (fn === "lyric") return [{ time: 1, text: `歌词${id}` }];
    return { songs: [] };
  };
  usePlayerStore.setState(usePlayerStore.getInitialState());
});

afterEach(() => flushPlaybackSnapshot());

test("不可用曲目自动跳过、加入熔断缓存并从当前队列与视图中即时剔除", async () => {
  const queue = [song(1), song(2)];
  respond = ({ fn, id }) => {
    if (fn === "song/url" && id === "1") return { data: [{ url: "" }] };
    if (fn === "song/url") return { data: [{ url: `https://example.test/${id}.mp3` }] };
    return [];
  };
  await state().playSong(queue[0], queue, queue);
  assert.equal(state().currentSong?.id, 2);
  assert.equal(isTrackDead(queue[0]), true);
  assert.equal(state().deadKeys.includes("netease:1"), true);
  assert.equal(state().queue.some((s) => s.id === 1), false);
});

test("音频起播超时看门狗 4.2 秒无响应自动触发失败回调", async (t) => {
  let failed = false;
  const unsub = audioPlayer.onLoadFail(() => {
    failed = true;
    return true;
  });
  state().setPlaying(true);
  await audioPlayer.play("https://example.test/hang.mp3", 0.8, 1);
  t.mock.timers.tick(4300);
  unsub();
  assert.equal(failed, true);
});

test("跨平台同数字 ID 歌曲的收藏、黑名单与播放次数互不冲突", async () => {
  const netease = song(77);
  const qq = song(77, { platform: "qq", platformId: "mid77" });
  state().toggleFavorite(netease);
  state().toggleFavorite(qq);
  assert.equal(state().favoriteSongs.length, 2);
  assert.equal(state().isFavorite(netease), true);
  assert.equal(state().isFavorite(qq), true);

  state().addToBlacklist(qq);
  const queue = [netease, qq, song(78)];
  await state().playSong(netease, queue, queue);
  state().nextSong();
  await setImmediate();
  assert.equal(state().currentSong?.id, 78);
  assert.equal(state().playCounts["netease:77"], 1);
  assert.equal(state().playCounts["netease:78"], 1);
});

test("睡眠渐弱独立于用户音量，静音恢复保持原值", async () => {
  await audioPlayer.play("https://example.test/fade.mp3", 0.8, 1);
  const el = audioPlayer.getAudioElement();
  audioPlayer.setSleepGain(0.5);
  assert.equal(el.volume, 0.4);
  state().setVolume(0.25);
  audioPlayer.setVolume(state().volume);
  assert.equal(el.volume, 0.125);
  state().toggleMute();
  assert.equal(state().volume, 0);
  state().toggleMute();
  assert.equal(state().volume, 0.25);
  audioPlayer.setSleepGain(1);
  assert.equal(el.volume, 0.25);
});

test("播放起播后自动预解析队列下一首并写入内存缓存，点下一首零网络延迟命中", async (t) => {
  let urlCalls = 0;
  respond = ({ fn, id }) => {
    if (fn === "song/url") {
      urlCalls++;
      return { data: [{ url: `https://example.test/${id}.mp3` }] };
    }
    if (fn === "lyric") return [{ time: 1, text: `歌词${id}` }];
    return { songs: [] };
  };
  const queue = [song(201), song(202), song(203)];
  await state().playSong(queue[0], queue, queue);
  assert.equal(urlCalls, 1);

  // 触发 450ms 后的后台预解析
  t.mock.timers.tick(500);
  await setImmediate();
  assert.ok(getCachedResolvedAudio(queue[1], state().audioQuality));

  const callsBeforeNext = urlCalls;
  await state().playSong(queue[1], queue, queue);
  assert.equal(urlCalls, callsBeforeNext);
});

test("网易云歌单链接解析、B站组合键、推荐歌单、LRC自动偏移与产品线配置均正常", () => {
  assert.equal(parseNeteasePlaylistId("3778678"), "3778678");
  assert.equal(parseNeteasePlaylistId("https://music.163.com/#/playlist?id=19723756&uct=1"), "19723756");
  assert.equal(parseNeteasePlaylistId("https://y.music.163.com/m/playlist/2884035"), "2884035");
  assert.equal(parseNeteasePlaylistId("invalid-link"), null);

  assert.equal(isSongKey("bilibili:BV1BZbSzZEGT"), true);
  assert.equal(RECOMMEND_PLAYLISTS.includes("3776523"), false);
  assert.ok(RECOMMEND_PLAYLISTS.length >= 5);
  assert.ok(ROAMING_GENRES.length >= 10);

  // 系统自动解析 LRC 标准 [offset:500] 偏移，无需用户手动调节
  const parsed = parseLRC("[offset:500]\n[00:02.00]第一句\n[00:05.50]第二句");
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].time, 1.5);
  assert.equal(parsed[1].time, 5.0);

  const profile = getProductProfile();
  assert.equal(profile.variant, "web-browser");
  assert.equal(profile.capabilities.inAppFloatingLyrics, true);
});

test("离线已下载曲目绕过在线死链熔断缓存，仍可立即播放", async () => {
  const s = song(301);
  // 先在线失败一次进入死链缓存
  respond = ({ fn }) => (fn === "song/url" ? { data: [{ url: "" }] } : []);
  await state().playSong(s, [s], [s]);
  assert.equal(isTrackDead(s), true);

  // 标记为已离线下载后恢复可用 URL，再次播放应直接成功而不被死链缓存误拦
  usePlayerStore.setState({ downloadedKeys: ["netease:301"] });
  respond = ({ fn }) => (fn === "song/url" ? { data: [{ url: "https://example.test/offline-301.mp3" }] } : []);
  await state().playSong(s, [s], [s]);
  assert.equal(state().currentSong?.id, 301);
  assert.equal(state().isPlaying, true);
});

test("Vercel Serverless API 入口 (api/music & api/music/comments) 路由契约正常", async () => {
  const { default: musicHandler } = await import("../api/music.js");
  const { default: commentsHandler } = await import("../api/music/comments.js");

  const runHandler = async (fn, url) => {
    let statusCode = 200;
    let body = "";
    const headers = {};
    const res = {
      set statusCode(v) { statusCode = v; },
      get statusCode() { return statusCode; },
      setHeader(k, v) { headers[k.toLowerCase()] = v; },
      end(str) { body = str; },
    };
    await fn({ url }, res);
    return { statusCode, headers, json: body ? JSON.parse(body) : null };
  };

  const invalidComment = await runHandler(commentsHandler, "/?id=not-a-number");
  assert.equal(invalidComment.statusCode, 200);
  assert.deepEqual(invalidComment.json, { hotComments: [], comments: [] });

  const unknownFn = await runHandler(musicHandler, "/api/music?fn=unknown-action");
  assert.equal(unknownFn.statusCode, 404);

  const badId = await runHandler(musicHandler, "/api/music?fn=playlist/detail&id=../../etc");
  assert.equal(badId.statusCode, 400);

  const badSongId = await runHandler(musicHandler, "/api/music?fn=song/url&platform=netease&id=abc");
  assert.equal(badSongId.statusCode, 400);

  const badMethod = await (async () => {
    let statusCode = 200;
    let body = "";
    const res = {
      set statusCode(v) { statusCode = v; },
      get statusCode() { return statusCode; },
      setHeader() {},
      end(str) { body = str; },
    };
    await musicHandler({ method: "POST", url: "/api/music?fn=playlist/detail&id=3778678" }, res);
    return { statusCode, body };
  })();
  assert.equal(badMethod.statusCode, 405);
});

test("悬浮歌词配色与字号偏好校验、范围钳制与持久化正常", async () => {
  const {
    clampLyricsSize,
    normalizeLyricsColor,
    loadFloatingLyricsPref,
    saveFloatingLyricsPref,
    lyricsTextStyle,
  } = await import("@/lib/floating-lyrics-pref");

  assert.equal(clampLyricsSize(8), 16);
  assert.equal(clampLyricsSize(99), 40);
  assert.equal(clampLyricsSize("invalid", 26), 26);
  assert.equal(normalizeLyricsColor("#22C55E"), "#22c55e");
  assert.equal(normalizeLyricsColor("gradient"), "gradient");
  assert.equal(normalizeLyricsColor("javascript:alert(1)"), "#ffffff");

  saveFloatingLyricsPref({ size: 34, color: "#fde68a" });
  assert.deepEqual(loadFloatingLyricsPref(), { size: 34, color: "#fde68a" });
  const styled = lyricsTextStyle({ size: 34, color: "#fde68a" });
  assert.equal(styled.style.fontSize, 34);
  assert.equal(styled.style.color, "#fde68a");
});

test("parseYRC 兼容网易云绝对毫秒与相对毫秒逐字格式并匹配译文", async () => {
  const { parseYRC } = await import("@/lib/parse-lrc");
  const { lyricIndex } = await import("@/lib/lyric-time");

  const yrcAbs = "[10000,3200](10000,400,0)犹(10400,500,0)豫(10900,800,0)几(11700,1500,0)遍";
  const yrcRel = "[20000,2000](0,500,0)再(500,500,0)回(1000,1000,0)到";
  const tlrc = "[00:10.00]Hesitated several times\n[00:20.20]Return again";

  const parsed = parseYRC(`${yrcAbs}\n${yrcRel}`, tlrc);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].time, 10);
  assert.equal(parsed[0].endTime, 13.2);
  assert.equal(parsed[0].text, "犹豫几遍");
  assert.equal(parsed[0].transText, "Hesitated several times");
  assert.equal(parsed[0].syllables?.length, 4);
  assert.equal(parsed[0].syllables?.[0].time, 10);
  assert.equal(parsed[0].syllables?.[3].duration, 1.5);

  assert.equal(parsed[1].time, 20);
  assert.equal(parsed[1].endTime, 22);
  assert.equal(parsed[1].syllables?.[0].time, 20);
  assert.equal(parsed[1].syllables?.[2].time, 21);
  assert.equal(parsed[1].transText, "Return again");

  assert.equal(lyricIndex(parsed, 9.9), -1);
  assert.equal(lyricIndex(parsed, 10.08), 0);
  assert.equal(lyricIndex(parsed, 20.05), 1);
  assert.equal(lyricIndex([], 10), -1);
});
