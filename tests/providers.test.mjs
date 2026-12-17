import assert from "node:assert/strict";
import test from "node:test";
import "./register-ts.mjs";

const { kugouAdapter } = await import("@/lib/platforms/kugou");

test("酷狗使用搜索返回的真实封面，缺失或异常地址回退到本地占位图", async (t) => {
  const info = [
    "http://imge.kugou.com/stdmusic/{size}/20231016/cover.jpg",
    "https://imge.kugou.com/stdmusic/240/pic.jpg",
    undefined,
    "https://imge.kugou.com.example.org/{size}/cover.png",
  ].map((union_cover, i) => ({
    songname: "歌曲" + i, hash: "abcdef" + i, album_id: "123", duration: 60,
    trans_param: union_cover ? { union_cover } : undefined,
  }));
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({
    status: 1, data: { info, total: info.length },
  }));
  const { songs } = await kugouAdapter.search("晴天", 1, 10, new AbortController().signal);
  assert.deepEqual(songs.map((s) => s.album.picUrl), [
    "https://imge.kugou.com/stdmusic/400/20231016/cover.jpg",
    "https://imge.kugou.com/stdmusic/240/pic.jpg",
    "",
    "",
  ]);
  assert.equal(fetch.mock.callCount(), 1);
});

const { GET } = await import("@/app/api/music/route");

test("QQ 主搜索超时或 5xx 时首屏批量查询联想详情，过滤付费曲，恢复后可立即重试", async (t) => {
  const calls = [];
  let restored = false;
  t.mock.method(globalThis, "fetch", async (url) => {
    const path = new URL(url);
    calls.push(path);
    if (path.pathname.endsWith("/client_search_cp")) {
      if (restored) return Response.json({ code: 0, data: { song: {
        list: [{ songmid: "main", songname: "完整结果" }], totalnum: 110,
      } } });
      if (calls.length === 1) throw new DOMException("timeout", "TimeoutError");
      return new Response(null, { status: 500 });
    }
    if (path.pathname.endsWith("/smartbox_new.fcg")) return Response.json({
      code: 0, data: { song: { itemlist: [{ mid: "A1" }, { mid: "B2" }, { mid: "&bad" }] } },
    });
    return Response.json({ code: 0, data: [
      { mid: "A1", name: "可用", singer: [{ name: "测试" }], interval: 201, pay: { pay_play: 0 } },
      { mid: "B2", name: "付费", pay: { pay_play: 1 } },
    ] });
  });
  const search = (offset = 0) => GET({ nextUrl: new URL(
    "http://localhost/api/music?fn=search&keywords=晴天&platform=qq&limit=10&offset=" + offset) });
  for (let i = 0; i < 2; i++) {
    const res = await search();
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    const data = await res.json();
    assert.equal(data.limited, true);
    assert.equal(data.hasMore, false);
    assert.equal(data.songs.length, 1);
    assert.equal(data.songs[0].duration, 201000);
    assert.equal(data.songs[0].platformId, "A1");
    assert.equal(calls.at(-1).searchParams.get("songmid"), "A1,B2");
  }
  assert.equal((await search(10)).status, 502);
  assert.equal(calls.length, 7);
  restored = true;
  assert.equal((await (await search()).json()).songs[0].platformId, "main");
});
