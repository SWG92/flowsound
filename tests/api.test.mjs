import assert from "node:assert/strict";
import test from "node:test";
import "./register-ts.mjs";

const { GET } = await import("@/app/api/music/route");
const { GET: getAlbum } = await import("@/app/api/music/album/route");
const { serverCacheKey, cachedRequest } = await import("@/lib/server-cache");

function request(query, handler = GET) {
  return handler({ nextUrl: new URL("http://localhost/api/music?" + query) });
}

const track = {
  id: 1, name: "Song", fee: 8, dt: 160000,
  ar: [{ id: 42, name: "A" }],
  al: { id: 12, name: "Album", picUrl: "https://example.org/cover" },
  h: { br: 320000 },
  mv: 9,
};

test("invalid actions, pagination, platforms and song IDs never reach providers", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", () => assert.fail("unexpected fetch"));
  for (const query of [
    "fn=search&limit=0", "fn=search&offset=-1", "fn=search&platform=invalid",
    "fn=song/url&id=12%26x=9", "fn=lyric&id=abc", "fn=playlist/detail&id=x",
  ]) {
    assert.equal((await request(query)).status, 400);
  }
  assert.equal((await request("fn=constructor")).status, 404);
  assert.equal(fetch.mock.callCount(), 0);
});

test("cache keys encode values separately and expired results are replaced", async () => {
  const key = serverCacheKey("search", { q: "a&x=b" });
  assert.notEqual(key, serverCacheKey("search", { q: "a", x: "b" }));
  assert.equal(await cachedRequest(key, 0, async () => 1), 1);
  assert.equal(await cachedRequest(key, 1000, async () => 2), 2);
});

test("identical searches share one request and preserve NetEase metadata", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({
    code: 200,
    result: { songCount: 55, songs: [track, { ...track, fee: 1 }, { ...track, privilege: { pl: 0 } }] },
  }));
  const a = "fn=search&keywords=A%26B";
  const b = a + "&platform=netease&_platform=qq&offset=0&limit=30";
  const [first, second] = await Promise.all([request(a), request(b)]);
  const result = await first.json();
  assert.deepEqual(result, await second.json());
  assert.equal(fetch.mock.callCount(), 1);
  const url = new URL(fetch.mock.calls[0].arguments[0]);
  assert.equal(url.hostname, "music.163.com");
  assert.equal(url.searchParams.get("s"), "A&B");
  assert.equal(result.hasMore, true);
  assert.equal(result.songs.length, 1);
  assert.equal(result.songs[0].album.picUrl, track.al.picUrl);
  assert.equal(result.songs[0].artists[0].name, "A");
  assert.deepEqual(result.songs[0].qualities, ["high"]);
  assert.equal(result.songs[0].mvId, 9);
});

test("upstream errors and timeouts never become cached zero-result searches", async (t) => {
  const query = "fn=search&keywords=no-match";
  const replies = [
    () => Response.json({ code: 200, result: "invalid payload" }),
    () => { throw new DOMException("timed out", "TimeoutError"); },
    () => Response.json({ code: 200, result: { songCount: 0 } }),
  ];
  const fetch = t.mock.method(globalThis, "fetch", async () => replies.shift()());
  for (const status of [502, 504]) {
    const response = await request(query);
    assert.equal(response.status, status);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
  }
  const result = { songs: [], total: 0, hasMore: false };
  assert.deepEqual(await (await request(query)).json(), result);
  assert.deepEqual(await (await request(query)).json(), result);
  assert.equal(fetch.mock.callCount(), 3);
});

test("QQ and KuGou reject business errors and return the original platform IDs on retry", async (t) => {
  const replies = [
    { code: 100, data: { song: { list: [], totalnum: 0 } } },
    { code: 0, data: { song: { list: [{ songmid: "mid", songname: "Test" }], totalnum: 1 } } },
    { status: 0, data: { info: [], total: 0 } },
    { status: 1, data: { total: 2, info: [
      { hash: "abcdef", songname: "Test", singername: "A、B", duration: 120 },
      { hash: "deadbeef", songname: "Paid", pay_type: 3 },
    ] } },
  ];
  t.mock.method(globalThis, "fetch", async () => Response.json(replies.shift()));
  for (const [platform, id] of [["qq", "mid"], ["kugou", "abcdef"]]) {
    const query = "fn=search&keywords=retry&platform=" + platform;
    assert.equal((await request(query)).status, 502);
    const { songs } = await (await request(query)).json();
    assert.equal(songs.length, 1);
    assert.equal(songs[0].platformId, id);
    assert.equal(songs[0].platform, platform);
  }
});

test("refresh invalidates stale audio URLs and empty URLs are never cached", async (t) => {
  const urls = ["http://example.org/old", "", "https://example.org/new"];
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({ url: urls.shift() }));
  const query = "fn=song/url&platform=kugou&id=abcd";
  const load = async (extra = "") => {
    const res = await request(query + extra);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    return (await res.json()).data[0].url;
  };
  assert.equal(await load(), "https://example.org/old");
  assert.equal(await load("&platformId=abcd"), "https://example.org/old");
  assert.equal(await load("&fresh=1"), "");
  assert.equal(await load(), "https://example.org/new");
  assert.equal(fetch.mock.callCount(), 3);
});

test("incomplete playlists are retried, restoring the original order", async (t) => {
  let failed = false;
  t.mock.method(globalThis, "fetch", async (url) => {
    if (url.includes("/playlist/detail")) return Response.json({
      code: 200,
      playlist: { tracks: [track], trackIds: [{ id: 1 }, { id: 2 }, { id: 3 }] },
    });
    if (!failed) {
      failed = true;
      return new Response(null, { status: 503 });
    }
    return Response.json({ code: 200, songs: [{ id: 3 }, { id: 2 }] });
  });
  const query = "fn=playlist/detail&id=55";
  const partial = await request(query);
  assert.equal(partial.headers.get("Cache-Control"), "no-store");
  assert.equal((await partial.json()).partial, true);
  const { playlist } = await (await request(query)).json();
  assert.deepEqual(playlist.tracks.map((song) => song.id), [1, 2, 3]);
});

test("album tracks expose artist, cover and duration in the player format", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ code: 200, album: track.al, songs: [track] }));
  const { songs } = await (await request("id=12", getAlbum)).json();
  assert.equal(songs[0].duration, track.dt);
  assert.deepEqual(songs[0].artists, track.ar);
  assert.deepEqual(songs[0].album, track.al);
});

test("KuGou word timestamps do not appear in displayed lyrics", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response("[1200,400]<0,200,0>A<200,200,0>B"));
  const res = await request("fn=lyric&platform=kugou&id=abcd");
  assert.deepEqual(await res.json(), [{ time: 1.2, text: "AB" }]);
});
