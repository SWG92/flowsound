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
  assert.equal(isSongKey("migu:600929000002915713"), true);
  assert.equal(isSongKey("kuwo:463021604"), true);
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

test("parseLRC 与 parseYRC 彻底过滤末尾制作人名单且不误伤正常歌词", async () => {
  const { parseYRC } = await import("@/lib/parse-lrc");
  const lrc = [
    "[00:01.00]作词：张三",
    "[00:05.00]吉他轻轻响起在耳边",
    "[00:10.00]封面上的微笑依然清晰",
    "[04:08.00]人声录音师：Cy.s",
    "[04:09.00]人声录音棚：QuarkStudio成都",
    "[04:10.00]弦乐编写：赵建飞",
    "[04:11.00]混音：178ky",
    "[04:12.00]封面：郑润泽",
    "[04:13.00]经纪公司：武汉青桔音乐传媒",
    "[04:14.00]网易云音乐特别企划",
  ].join("\n");
  const parsedLrc = parseLRC(lrc);
  assert.deepEqual(
    parsedLrc.map((l) => l.text),
    ["吉他轻轻响起在耳边", "封面上的微笑依然清晰"]
  );

  const yrc = [
    "[1000,1000](1000,500,0)人声(1500,500,0)录音棚：QuarkStudio",
    "[5000,2000](5000,1000,0)风吹(6000,1000,0)过街角",
    "[240000,1000](240000,500,0)经纪(240500,500,0)公司：某某传媒",
  ].join("\n");
  const parsedYrc = parseYRC(yrc);
  assert.deepEqual(parsedYrc.map((l) => l.text), ["风吹过街角"]);
});

test("server/web-api.mjs 支持 B站/stream 安全校验且拦截非法 bvid", async () => {
  const { handleWebApiRequest } = await import("../server/web-api.mjs");
  let statusCode = 200;
  let body = "";
  const res = {
    set statusCode(v) { statusCode = v; },
    get statusCode() { return statusCode; },
    setHeader() {},
    end(str) { body = str || ""; },
  };
  await handleWebApiRequest({ method: "GET", url: "/api/music?fn=stream&bvid=http://evil.test" }, res);
  assert.equal(statusCode, 400);
  assert.match(body, /Invalid bvid/);

  let urlStatus = 200;
  let urlBody = "";
  const urlRes = {
    set statusCode(v) { urlStatus = v; },
    get statusCode() { return urlStatus; },
    setHeader() {},
    end(str) { urlBody = str || ""; },
  };
  await handleWebApiRequest({ method: "GET", url: "/api/music?fn=song/url&platform=bilibili&id=bad" }, urlRes);
  assert.equal(urlStatus, 400);
  assert.match(urlBody, /Invalid bvid/);

  let kuwoStatus = 200;
  let kuwoBody = "";
  const kuwoRes = {
    set statusCode(v) { kuwoStatus = v; },
    get statusCode() { return kuwoStatus; },
    setHeader() {},
    end(str) { kuwoBody = str || ""; },
  };
  await handleWebApiRequest({ method: "GET", url: "/api/music?fn=song/url&platform=kuwo&id=abc" }, kuwoRes);
  assert.equal(kuwoStatus, 400);
  assert.match(kuwoBody, /Invalid kuwo rid/);

  let miguStatus = 200;
  let miguBody = "";
  const miguRes = {
    set statusCode(v) { miguStatus = v; },
    get statusCode() { return miguStatus; },
    setHeader() {},
    end(str) { miguBody = str || ""; },
  };
  await handleWebApiRequest({ method: "GET", url: "/api/music?fn=song/url&platform=migu&id=12" }, miguRes);
  assert.equal(miguStatus, 400);
  assert.match(miguBody, /Invalid migu contentId/);
});

test("歌词同步统一使用 LYRIC_LEAD_SEC 提前量，消除 80ms 回跳抖动", async () => {
  const { LYRIC_LEAD_SEC } = await import("@/lib/lyric-time");
  assert.equal(LYRIC_LEAD_SEC, 0.08);
  state().setLyrics([
    { time: 10, text: "第一句" },
    { time: 15, text: "第二句" },
  ]);
  state().setCurrentTime(9.95);
  assert.equal(state().currentLyricIndex, 0);
  state().setCurrentTime(9.9);
  assert.equal(state().currentLyricIndex, -1);
  state().setCurrentTime(14.95);
  assert.equal(state().currentLyricIndex, 1);
});

test("网页端 resolveSongAudio 按 audioQuality 传递对应比特率参数", async () => {
  const { resolveSongAudio } = await import("@/lib/backend");
  const seen = [];
  respond = (p) => {
    if (p.fn === "song/url") {
      seen.push(p.br);
      return { data: [{ url: `https://example.test/${p.id}-${p.br}.mp3` }] };
    }
    return [];
  };
  const s = song(401);
  await resolveSongAudio(s, "smooth");
  await resolveSongAudio(s, "standard");
  await resolveSongAudio(s, "high");
  await resolveSongAudio(s, "lossless");
  assert.deepEqual(seen, ["96000", "128000", "320000", "999000"]);
});

test("暂停态切换音质不误起播且切源时自动补拉缺失歌词", async () => {
  let urlCalls = 0;
  let lyricCalls = 0;
  respond = ({ fn, id, platform, target }) => {
    if (fn === "song/url") {
      urlCalls++;
      const source = target || platform || "netease";
      return {
        data: [{ url: `https://example.test/${source}-${id}.mp3` }],
        source,
      };
    }
    if (fn === "lyric") {
      lyricCalls++;
      return lyricCalls >= 2 ? [{ time: 1, text: "补拉的歌词" }] : [];
    }
    return [];
  };

  const s = song(501);
  await state().playSong(s, [s], [s]);
  await setImmediate();
  assert.equal(state().lyrics.length, 0);
  assert.equal(state().isPlaying, true);

  // 暂停态切音质：保持暂停、清空旧 URL、不立即重新拉流起播
  state().setPlaying(false);
  const callsBeforeQuality = urlCalls;
  state().setAudioQuality("lossless");
  await setImmediate();
  assert.equal(state().isPlaying, false);
  assert.equal(state().currentSong?.url, undefined);
  assert.equal(urlCalls, callsBeforeQuality);

  // 切源：原歌词为空时应自动补拉新平台歌词
  await state().switchSource("qq");
  await setImmediate();
  assert.equal(lyricCalls >= 2, true);
  assert.equal(state().lyrics[0]?.text, "补拉的歌词");
});

test("队列上下移动 reorderQueue 与另存为歌单正常", () => {
  const q = [song(601), song(602), song(603)];
  usePlayerStore.setState({ queue: q, queueIndex: 0, currentSong: q[0] });

  state().reorderQueue(1, 2);
  assert.deepEqual(state().queue.map((s) => s.id), [601, 603, 602]);
  state().reorderQueue(2, 0);
  assert.deepEqual(state().queue.map((s) => s.id), [602, 601, 603]);
  assert.equal(state().queueIndex, 1);

  const created = state().createPlaylist("队列快照");
  assert.ok(created);
  const added = state().addSongsToPlaylist(created.id, state().queue);
  assert.equal(added, 3);
  const savedPl = state().playlists.find((p) => p.id === created.id);
  assert.deepEqual(savedPl?.songs.map((s) => s.id), [602, 601, 603]);
});

test("resolveSongAudio({ bypassCache: true }) 取代在途预取且晚到预取不覆盖新鲜缓存", async () => {
  const { resolveSongAudio } = await import("@/lib/backend");
  let resolveStale;
  let resolveFresh;
  const staleDeferred = new Promise((r) => { resolveStale = r; });
  const freshDeferred = new Promise((r) => { resolveFresh = r; });
  const seen = [];

  respond = (p) => {
    if (p.fn === "song/url") {
      seen.push({ fresh: p.fresh ?? null, id: p.id });
      if (p.fresh === "1") return freshDeferred;
      return staleDeferred;
    }
    return [];
  };

  const s = song(701);
  const prefetchPromise = resolveSongAudio(s, "high");
  const refreshPromise = resolveSongAudio(s, "high", undefined, { bypassCache: true });
  assert.equal(seen.length, 2);
  assert.equal(seen[0].fresh, null);
  assert.equal(seen[1].fresh, "1");

  // 刷新先返回，写入新鲜缓存
  resolveFresh({ data: [{ url: "https://example.test/fresh-701.mp3" }], source: "netease" });
  const freshResult = await refreshPromise;
  assert.equal(freshResult?.url, "https://example.test/fresh-701.mp3");
  assert.equal(getCachedResolvedAudio(s, "high")?.url, "https://example.test/fresh-701.mp3");

  // 晚到的旧预取随后返回，绝不能覆盖缓存中的新鲜直链
  resolveStale({ data: [{ url: "https://example.test/stale-701.mp3" }], source: "netease" });
  const staleResult = await prefetchPromise;
  assert.equal(staleResult?.url, "https://example.test/stale-701.mp3");
  assert.equal(getCachedResolvedAudio(s, "high")?.url, "https://example.test/fresh-701.mp3");

  // 再次读取应直接命中新鲜缓存，不再发网络请求
  const cachedAgain = await resolveSongAudio(s, "high");
  assert.equal(cachedAgain?.url, "https://example.test/fresh-701.mp3");
  assert.equal(seen.length, 2);
});

test("server/web-api.mjs 支持 target 严格隔离、fresh 绕过缓存、QQ M500 补查与酷狗 backup_url 兜底", async () => {
  const { handleWebApiRequest } = await import("../server/web-api.mjs");
  const prevFetch = globalThis.fetch;

  const callApi = async (url) => {
    let statusCode = 200;
    let body = "";
    const res = {
      set statusCode(v) { statusCode = v; },
      get statusCode() { return statusCode; },
      setHeader() {},
      end(str) { body = str || ""; },
    };
    await handleWebApiRequest({ method: "GET", url }, res);
    return { statusCode, json: body ? JSON.parse(body) : null };
  };

  try {
    // 1. QQ 直连首次 purl 为空时自动用 M500{songmid}.mp3 补查，并跳过空的 sip 项
    let qqCalls = 0;
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes("u.y.qq.com/cgi-bin/musicu.fcg")) {
        qqCalls++;
        const rawData = new URL(u).searchParams.get("data") || "{}";
        const payload = JSON.parse(rawData);
        const hasFilename = Array.isArray(payload?.req_0?.param?.filename);
        if (!hasFilename) {
          return {
            ok: true,
            json: async () => ({
              code: 0,
              req_0: { data: { sip: ["", "http://ws.stream.qqmusic.qq.com/"], midurlinfo: [{ purl: "" }] } },
            }),
          };
        }
        assert.deepEqual(payload.req_0.param.filename, ["M500001abcde1234.mp3"]);
        return {
          ok: true,
          json: async () => ({
            code: 0,
            req_0: { data: { sip: ["", "http://ws.stream.qqmusic.qq.com/"], midurlinfo: [{ purl: "M500001abcde1234.mp3?vkey=ok" }] } },
          }),
        };
      }
      throw new Error(`unexpected fetch: ${u}`);
    };
    const qqRes = await callApi("/api/music?fn=song/url&platform=qq&id=001abcde1234&target=qq");
    assert.equal(qqRes.statusCode, 200);
    assert.equal(qqCalls, 2);
    assert.equal(qqRes.json.source, "qq");
    assert.equal(qqRes.json.data[0].url, "https://ws.stream.qqmusic.qq.com/M500001abcde1234.mp3?vkey=ok");

    // 2. 酷狗直连 url 为空时回退首个非空 backup_url，且缓存生效、fresh=1 跳过缓存
    let kgCalls = 0;
    const hash = "abcdef0123456789abcdef0123456789";
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes("m.kugou.com/app/i/getSongInfo.php")) {
        kgCalls++;
        return {
          ok: true,
          json: async () => ({
            url: "",
            backup_url: ["", `http://backup.kugou.test/v${kgCalls}.mp3`],
          }),
        };
      }
      throw new Error(`unexpected fetch: ${u}`);
    };
    const kg1 = await callApi(`/api/music?fn=song/url&platform=kugou&id=${hash}&target=kugou`);
    assert.equal(kg1.json.data[0].url, "https://backup.kugou.test/v1.mp3");
    assert.equal(kgCalls, 1);

    const kgCached = await callApi(`/api/music?fn=song/url&platform=kugou&id=${hash}&target=kugou`);
    assert.equal(kgCached.json.data[0].url, "https://backup.kugou.test/v1.mp3");
    assert.equal(kgCalls, 1);

    const kgFresh = await callApi(`/api/music?fn=song/url&platform=kugou&id=${hash}&target=kugou&fresh=1`);
    assert.equal(kgFresh.json.data[0].url, "https://backup.kugou.test/v2.mp3");
    assert.equal(kgCalls, 2);

    // 3. 指定 target=qq 失败时绝不跨平台回退到酷狗或 B站
    const requestedHosts = [];
    globalThis.fetch = async (url) => {
      const u = String(url);
      requestedHosts.push(new URL(u).hostname);
      return { ok: true, json: async () => ({ code: 0, data: { song: { itemlist: [] } } }) };
    };
    const strictTarget = await callApi(
      "/api/music?fn=song/url&platform=netease&id=12345&name=%E6%99%B4%E5%A4%A9&artist=%E5%91%A8%E6%9D%B0%E4%BC%A6&target=qq"
    );
    assert.equal(strictTarget.statusCode, 200);
    assert.equal(strictTarget.json.source, "qq");
    assert.equal(strictTarget.json.data[0].url, "");
    assert.equal(requestedHosts.every((h) => h.includes("qq.com")), true);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test("点击下载先进入确认弹窗待确认，不直接触发网络请求；取消与已下载/本地曲目均正确处理", async () => {
  let urlCalls = 0;
  respond = (p) => {
    if (p.fn === "song/url") {
      urlCalls++;
      return { data: [{ url: `https://example.test/${p.id}-${p.br}.mp3` }] };
    }
    return [];
  };

  const s = song(801);
  state().requestDownload(s);
  assert.equal(state().pendingDownloadSong?.id, 801);
  assert.equal(urlCalls, 0);

  // 取消确认后清空 pendingDownloadSong，仍未发起下载请求
  state().cancelDownloadConfirm();
  assert.equal(state().pendingDownloadSong, null);
  assert.equal(urlCalls, 0);

  // 已下载或本地歌曲直接提示，不弹确认窗
  usePlayerStore.setState({ downloadedKeys: ["netease:801"] });
  state().requestDownload(s);
  assert.equal(state().pendingDownloadSong, null);

  state().requestDownload(song(802, { platform: "local", platformId: "loc-1" }));
  assert.equal(state().pendingDownloadSong, null);
});

test("多选批量：批量收藏/取消收藏只变更差异，批量移出歌单返回实际数量", () => {
  const a = song(901);
  const b = song(902);
  const c = song(903, { url: "https://example.test/tmp.mp3" });
  state().toggleFavorite(a);
  assert.equal(state().setFavoriteMany([a, b, c], true), 2);
  assert.deepEqual(state().favoriteKeys, ["netease:901", "netease:902", "netease:903"]);
  // 持久化时去掉临时播放地址
  assert.equal(state().favoriteSongs.some((s) => s.url), false);
  assert.equal(state().setFavoriteMany([a, b], false), 2);
  assert.deepEqual(state().favoriteKeys, ["netease:903"]);
  assert.equal(state().setFavoriteMany([a], false), 0);

  const pl = state().createPlaylist("批量歌单");
  assert.equal(state().addSongsToPlaylist(pl.id, [a, b, c]), 3);
  assert.equal(state().removeSongsFromPlaylist(pl.id, [a, c, song(999)]), 2);
  assert.deepEqual(state().playlists.find((p) => p.id === pl.id).songs.map((s) => s.id), [902]);
});

test("批量下载请求过滤本地/已下载/下载中曲目，仅 1 首时退化为单曲确认", () => {
  usePlayerStore.setState({ downloadedKeys: ["netease:912"], downloadingKeys: ["netease:913"] });
  const list = [
    song(911),
    song(911),
    song(912),
    song(913),
    song(914, { platform: "local", platformId: "loc-914" }),
    song(915),
  ];
  state().requestBatchDownload(list);
  assert.deepEqual(state().pendingBatchDownload.map((s) => s.id), [911, 915]);
  assert.equal(state().pendingDownloadSong, null);
  state().cancelDownloadConfirm();
  assert.equal(state().pendingBatchDownload, null);

  state().requestBatchDownload([song(912), song(916)]);
  assert.equal(state().pendingBatchDownload, null);
  assert.equal(state().pendingDownloadSong?.id, 916);

  state().cancelDownloadConfirm();
  state().requestBatchDownload([song(912), song(913)]);
  assert.equal(state().pendingBatchDownload, null);
  assert.equal(state().pendingDownloadSong, null);
});

test("网页端批量下载逐首触发并统计成功/失败，结束后清理下载中状态与进度", async (t) => {
  let clicks = 0;
  globalThis.document = { createElement: () => ({ click() { clicks++; } }) };
  respond = ({ fn, id }) => {
    if (fn === "song/url") return { data: [{ url: id === "922" ? "" : `https://example.test/${id}.mp3` }] };
    return [];
  };
  try {
    const run = state().downloadSongs([song(921), song(922), song(923)], "standard");
    assert.equal(state().pendingBatchDownload, null);
    assert.deepEqual(state().batchDownload, { total: 3, done: 0, failed: 0 });
    assert.equal(state().downloadingKeys.length, 3);
    for (let i = 0; i < 20 && state().batchDownload; i++) {
      await setImmediate();
      t.mock.timers.tick(700);
    }
    await run;
    assert.equal(clicks, 2);
    assert.equal(state().batchDownload, null);
    assert.deepEqual(state().downloadingKeys, []);
  } finally {
    delete globalThis.document;
  }
});

test("parseKRC 解析酷狗毫秒级逐字音节、对齐内嵌双语翻译并彻底过滤头部 0ms 制作人横幅", async () => {
  const { parseKRC } = await import("@/lib/parse-lrc");
  const langJson = JSON.stringify({
    content: [
      {
        type: 1,
        lyricContent: [
          [" "],
          [" "],
          ["When we first felt nervous"],
          ["Lost in thought"],
        ],
      },
    ],
  });
  const langB64 = Buffer.from(langJson, "utf8").toString("base64");
  const krc = [
    "[ar:郑润泽]",
    "[ti:遐想]",
    "[offset:0]",
    `[language:${langB64}]`,
    "[0,0]<0,0,0>郑润泽 - 遐想",
    "[0,500]<0,100,0>音编修音：谭玉堂",
    "[1119,3206]<0,285,0>想<285,286,0>起<571,355,0>我<926,356,0>们",
    "[4752,1776]<0,496,0>越<496,428,0>迷<924,852,0>茫",
  ].join("\n");

  const lines = parseKRC(krc);
  assert.equal(lines.length, 2);
  assert.equal(lines[0].text, "想起我们");
  assert.ok(Math.abs(lines[0].time - 1.119) < 1e-4);
  assert.equal(lines[0].transText, "When we first felt nervous");
  assert.equal(lines[0].syllables?.length, 4);
  assert.ok(Math.abs(lines[0].syllables[1].time - (1.119 + 0.285)) < 1e-4);
  assert.equal(lines[1].text, "越迷茫");
  assert.equal(lines[1].transText, "Lost in thought");
});

test("单曲记忆歌词时间偏移校准：按 songKey 独立持久化、立即刷新高亮行并校准点击跳播落点", async () => {
  const { effectiveLyricTime, lyricSeekTarget, LYRIC_LEAD_SEC } = await import("@/lib/lyric-time");
  const trackA = song(951);
  const trackB = song(952);
  respond = ({ fn, id }) => {
    if (fn === "song/url") return { data: [{ url: `https://example.test/${id}.mp3` }] };
    if (fn === "lyric") {
      return [
        { time: 2.0, text: "第一句" },
        { time: 5.0, text: "第二句" },
      ];
    }
    return [];
  };

  await state().playSong(trackA, [trackA, trackB]);
  await setImmediate();
  state().setCurrentTime(4.5);
  assert.equal(state().currentLyricIndex, 0);

  // 提前 +0.6s 后，4.5s + 0.08s + 0.6s = 5.18s >= 5.0s，立即切至第二句并写入单曲记忆
  state().adjustLyricOffset(0.6);
  assert.equal(state().lyricOffset, 0.6);
  assert.equal(state().currentLyricIndex, 1);
  assert.equal(state().lyricOffsets["netease:951"], 0.6);
  // 点击 5.0s 歌词行时，目标音频落点应抵消 +0.6s 偏移 -> 4.4s
  assert.ok(Math.abs(lyricSeekTarget(5.0, state().lyricOffset) - 4.4) < 1e-6);
  // 倍速 1.5x 时提前量按倍速线性缩放
  assert.ok(Math.abs(effectiveLyricTime(10, 1.5, -0.4) - (10 + LYRIC_LEAD_SEC * 1.5 - 0.4)) < 1e-6);

  // 切到 trackB 时偏移自动归 0；切回 trackA 时自动恢复 +0.6s
  await state().playSong(trackB, [trackA, trackB]);
  assert.equal(state().lyricOffset, 0);
  await state().playSong(trackA, [trackA, trackB]);
  assert.equal(state().lyricOffset, 0.6);

  state().resetLyricOffset();
  assert.equal(state().lyricOffset, 0);
  assert.equal(state().lyricOffsets["netease:951"], undefined);
});

test("parseKRC 归一化康熙部首字形并彻底过滤含康熙部首的制作人行", async () => {
  const { parseKRC } = await import("@/lib/parse-lrc");
  const krc = [
    "[offset:0]",
    "[3929,1403]<0,281,0>混<281,280,0>\u2FB3<561,281,0>：<842,280,0>T<1123,280,0>C",
    "[6736,3434]<0,10,0>封<10,10,0>\u2FAF<20,10,0>：<30,10,0>Ms.CANG",
    "[10180,2500]<0,350,0>你<350,400,0>总<750,280,0>问<1030,400,0>在<1430,350,0>\u2F00<1780,720,0>起",
  ].join("\n");

  const lines = parseKRC(krc);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].text, "你总问在一起");
  assert.equal(lines[0].syllables?.map((s) => s.text).join(""), "你总问在一起");
});

test("setDuration 检测到真实解码时长偏离 >= 2s 时自动按真实时长重拉歌词对齐", async () => {
  const lyricDurations = [];
  const track = { ...song(961), duration: 148000 };
  respond = ({ fn, id, duration }) => {
    if (fn === "song/url") return { data: [{ url: `https://example.test/${id}.mp3` }] };
    if (fn === "lyric") {
      const dur = Number(duration || 0);
      lyricDurations.push(dur);
      if (dur >= 155000) {
        return [{ time: 11.2, text: "重对齐后的歌词" }];
      }
      return [{ time: 10.7, text: "初始歌词" }];
    }
    return [];
  };

  await state().playSong(track, [track]);
  await setImmediate();
  assert.deepEqual(lyricDurations, [148000]);
  assert.equal(state().lyrics[0]?.text, "初始歌词");

  // 偏差 0.5s < 2s：不触发多余请求
  state().setDuration(148.5);
  await setImmediate();
  assert.deepEqual(lyricDurations, [148000]);

  // 偏差 8s >= 2s：自动按真实时长重拉一次并替换歌词
  state().setDuration(156.0);
  await setImmediate();
  await setImmediate();
  assert.deepEqual(lyricDurations, [148000, 156000]);
  assert.equal(state().lyrics[0]?.text, "重对齐后的歌词");

  // 同秒级抖动去重：不再重复发起请求
  state().setDuration(156.2);
  await setImmediate();
  assert.deepEqual(lyricDurations, [148000, 156000]);
});

test("shuffleQueue 将当前曲目固定首位、保留完整队列集合且置 queueIndex 为 0", async () => {
  const list = [song(971), song(972), song(973), song(974), song(975)];
  usePlayerStore.setState({
    currentSong: list[2],
    queue: list,
    queueIndex: 2,
  });

  state().shuffleQueue();
  const after = state();
  assert.equal(after.queueIndex, 0);
  assert.equal(after.queue[0].id, 973);
  assert.equal(after.queue.length, 5);
  assert.deepEqual(
    after.queue.map((s) => s.id).sort((a, b) => a - b),
    [971, 972, 973, 974, 975]
  );
});
