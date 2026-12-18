import test from "node:test";
import assert from "node:assert/strict";
import "./register-ts.mjs";
const { libraryView, durationLabel, missingTracks } = await import("@/lib/library-tracks");

const first = { id: 10, name: "Song 10", artists: [{ name: "雨" }], album: { name: "日落" }, duration: 180000 };
const second = { ...first, id: 2, name: "Song 2", platform: "qq", platformId: "abc" };

test("过滤后再统计，关键词跨字段匹配，数字自然排序且不改原始顺序", () => {
  const songs = [first, second, { ...first, id: 4, fee: 1 }, { ...first, id: 5 }];
  const view = (q, p, order) => libraryView(songs, [5], q, p, order, { 2: 8 });
  assert.deepEqual(view("雨 ＳＯＮＧ  日落", "qq", "original"), { tracks: [second], total: 2 });
  assert.deepEqual(view("", "netease", "original").tracks, [first]);
  assert.deepEqual(view("", "all", "title").tracks, [second, first]);
  assert.deepEqual(view("", "all", "count").tracks, [second, first]);
  assert.deepEqual(view("", "all", "original").tracks, [first, second]);
  assert.equal(durationLabel([first, second]), "6 分钟");
  assert.equal(durationLabel([{ duration: 3600000 }]), "1 小时");
});

test("按平台和原生 ID 去重，跨平台版本共存，剔除临时地址", () => {
  const input = { ...second, id: first.id, url: "temporary" };
  assert.deepEqual(missingTracks([first], [first, input, second]), [{ ...second, id: first.id }]);
  assert.equal(input.url, "temporary");
});
