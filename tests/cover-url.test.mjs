import "./register-ts.mjs";
import test from "node:test";
import assert from "node:assert/strict";

const {
  optimizeCoverUrl,
  quantizeCoverSize,
  resizeCoverUrl,
  setCoverProxyBase,
  coverImage,
} = await import("../src/lib/utils.ts");

test("quantizeCoverSize 将零散尺寸收敛为 160 / 320 / 540 三档", () => {
  assert.equal(quantizeCoverSize(80), 160);
  assert.equal(quantizeCoverSize(100), 160);
  assert.equal(quantizeCoverSize(160), 160);
  assert.equal(quantizeCoverSize(240), 320);
  assert.equal(quantizeCoverSize(360), 320);
  assert.equal(quantizeCoverSize(540), 540);
  assert.equal(quantizeCoverSize(640), 540);
});

test("optimizeCoverUrl 规整网易云、QQ、B站、酷狗与酷我封面地址", () => {
  assert.equal(
    optimizeCoverUrl("http://p2.music.126.net/abc/123.jpg?param=800y800", 100),
    "https://p1.music.126.net/abc/123.jpg?imageView&thumbnail=160y160&type=webp"
  );
  assert.equal(
    optimizeCoverUrl("https://y.qq.com/music/photo_new/T002R300x300M000000MkMni19ClKG.jpg", 120),
    "https://y.gtimg.cn/music/photo_new/T002R150x150M000000MkMni19ClKG.jpg"
  );
  assert.equal(
    optimizeCoverUrl("https://y.gtimg.cn/music/photo_new/T002R300x300M000000MkMni19ClKG.jpg", 640),
    "https://y.gtimg.cn/music/photo_new/T002R500x500M000000MkMni19ClKG.jpg"
  );
  assert.equal(
    optimizeCoverUrl("https://i1.hdslb.com/bfs/archive/abc.jpg@640w_640h.png", 120),
    "https://i1.hdslb.com/bfs/archive/abc.jpg@160w_160h_1c.webp"
  );
  assert.equal(
    optimizeCoverUrl("http://imge.kugou.com/stdmusic/400/20260101/test.jpg", 100),
    "https://imge.kugou.com/stdmusic/150/20260101/test.jpg"
  );
  assert.equal(
    optimizeCoverUrl("http://img4.kuwo.cn/star/albumcover/300/s4s98/44/74212599.jpg", 120),
    "https://img4.kuwo.cn/star/albumcover/120/s4s98/44/74212599.jpg"
  );
  // 本地与内联地址保持原样
  assert.equal(
    optimizeCoverUrl("http://127.0.0.1:12345/local/cover/abcd", 160),
    "http://127.0.0.1:12345/local/cover/abcd"
  );
  assert.equal(optimizeCoverUrl("/icon-192.svg", 160), "/icon-192.svg");
});

test("setCoverProxyBase 仅包装白名单 HTTPS 远程封面且透传本地封面", () => {
  setCoverProxyBase("http://127.0.0.1:45678/");
  try {
    const proxied = resizeCoverUrl("http://p3.music.126.net/abc/123.jpg", 100);
    assert.equal(
      proxied,
      "http://127.0.0.1:45678/proxy/cover?url=" +
        encodeURIComponent("https://p1.music.126.net/abc/123.jpg?imageView&thumbnail=160y160&type=webp")
    );
    // 非白名单域名不会被本地代理转发
    assert.equal(
      resizeCoverUrl("https://evil.example/a.jpg", 160),
      "https://evil.example/a.jpg"
    );
    // 本地封面直通，不二次套代理
    assert.equal(
      resizeCoverUrl("http://127.0.0.1:45678/local/cover/deadbeef", 160),
      "http://127.0.0.1:45678/local/cover/deadbeef"
    );
    // coverImage 复用 resizeCoverUrl 并在无图时回退默认图标
    assert.equal(coverImage(undefined, 160), "/icon-192.svg");
  } finally {
    setCoverProxyBase("");
  }
});
