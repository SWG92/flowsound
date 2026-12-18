import assert from "node:assert/strict";
import { test } from "node:test";
import "./register-ts.mjs";

const { mergeSongs, playableSongs } = await import("@/lib/song-list");
const { searchAllPlatforms, getPlaylistSongs, getSongUrl, clearApiCache } = await import("@/lib/api");

function song(id, name, artists = ["歌手 A", "歌手 B"]) {
  return { id, name, artists: artists.map((name) => ({ name })) };
}

test("跨平台与翻页去重保留首选来源、现场版及不同歌手的翻唱", () => {
  const first = song(1, " Test ");
  const live = song(2, "Test (Live)");
  const cover = song(3, "Test", ["不同歌手"]);
  const copy = song(4, "ＴＥＳＴ", ["歌手 B", "歌手 A"]);
  assert.deepEqual(mergeSongs([first], [copy, live, cover, live, song(1, "改名")]), [first, live, cover]);
  assert.deepEqual(playableSongs([first, { ...live, fee: 1 }, cover], [1]), [cover]);
});

function mockFetch(t, handler) {
  const original = globalThis.window;
  globalThis.window = { location: { origin: "https://example.test" } };
  t.after(() => {
    globalThis.window = original;
    clearApiCache();
  });
  t.mock.method(globalThis, "fetch", async (url) => handler(new URL(url).searchParams));
}

test("部分搜索失败不缓存故障，重试只补缺失平台，全部失败也可恢复", async (t) => {
  const calls = { netease: 0, qq: 0, kugou: 0 };
  let fail = ["qq"];
  mockFetch(t, (query) => {
    const id = query.get("platform");
    calls[id]++;
    return fail.includes(id)
      ? Response.json({ error: "unavailable" }, { status: 502 })
      : Response.json({ songs: [song(1, "同一首歌")], total: 1, hasMore: false });
  });
  const partial = await searchAllPlatforms("test");
  assert.deepEqual(partial.failedPlatforms, ["qq"]);
  assert.equal(partial.songs.length, 1);
  fail = [];
  assert.deepEqual((await searchAllPlatforms("test")).failedPlatforms, []);
  assert.deepEqual(calls, { netease: 1, qq: 2, kugou: 1 });
  fail = Object.keys(calls);
  await assert.rejects(searchAllPlatforms("all fail"));
  fail = [];
  assert.equal((await searchAllPlatforms("all fail")).songs.length, 1);
});

test("并发歌单只发一次请求，残缺的批次允许重试，播放重试强制刷新地址", async (t) => {
  const urls = [];
  mockFetch(t, (params) => {
    urls.push(params);
    if (params.get("fn") === "song/url") return Response.json({ url: "https://example.test/song.mp3" });
    return Response.json({ playlist: { tracks: [song(1, "test")] }, partial: urls.length === 1 });
  });
  await Promise.all([getPlaylistSongs(42), getPlaylistSongs("42")]);
  assert.equal(urls.length, 1);
  await getPlaylistSongs(42);
  await getPlaylistSongs(42);
  assert.equal(urls.length, 2);
  await getSongUrl(1, "high");
  await getSongUrl(1, "high");
  await getSongUrl(1, "high", "netease", undefined, true);
  assert.equal(urls.length, 4);
  assert.equal(urls.at(-1).get("fresh"), "1");
});

test("预取与点播共享请求，迟到的预取不能覆盖刷新后的音源", async (t) => {
  const slow = Promise.withResolvers();
  let calls = 0;
  mockFetch(t, (q) => {
    calls++;
    return q.get("fresh") ? { ok: true, json: async () => ({ url: "new" }) } : slow.promise;
  });
  const first = getSongUrl(809, "high");
  const second = getSongUrl(809, "high");
  assert.equal(calls, 1);
  assert.equal(await getSongUrl(809, "high", "netease", undefined, true), "new");
  slow.resolve({ ok: true, json: async () => ({ url: "old" }) });
  await Promise.all([first, second]);
  assert.equal(await getSongUrl(809, "high"), "new");
  assert.equal(calls, 2);
});
