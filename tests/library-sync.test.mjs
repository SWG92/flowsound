import test from "node:test";
import assert from "node:assert/strict";
import "./register-ts.mjs";

const { LIBRARY_META_KEY, reconcileLibrarySnapshots, serializeLibraryMeta } = await import("@/lib/library-sync");

const song = (id, platform = "netease", platformId = String(id)) => ({
  id,
  name: `歌曲${id}`,
  artists: [{ id: 1, name: "歌手" }],
  album: { id: 1, name: "专辑", picUrl: "" },
  duration: 180000,
  platform,
  platformId,
});

test("双端均为空或内容完全一致时返回 noop", () => {
  assert.equal(reconcileLibrarySnapshots({}, null).action, "noop");

  const favs = JSON.stringify([song(1)]);
  const meta = serializeLibraryMeta({ updatedAt: 1000, revision: 2 });
  const r = reconcileLibrarySnapshots(
    { flowsound_favorite_songs: favs, [LIBRARY_META_KEY]: meta },
    { flowsound_favorite_songs: favs, [LIBRARY_META_KEY]: meta }
  );
  assert.equal(r.action, "noop");
  assert.equal(r.reason, "already-in-sync");
});

test("单边为空时自动从有数据的一方恢复", () => {
  const disk = { flowsound_favorite_songs: JSON.stringify([song(10)]) };
  const r1 = reconcileLibrarySnapshots({}, disk, 5000);
  assert.equal(r1.action, "use-disk");
  assert.equal(JSON.parse(r1.snapshot.flowsound_favorite_songs).length, 1);

  const local = { flowsound_favorite_songs: JSON.stringify([song(11)]) };
  const r2 = reconcileLibrarySnapshots(local, null, 5000);
  assert.equal(r2.action, "use-local");
  assert.equal(JSON.parse(r2.snapshot.flowsound_favorite_songs).length, 1);
});

test("磁盘时间戳或版本号更新时绝不用旧 WebView 数据覆盖磁盘", () => {
  const local = {
    flowsound_favorite_songs: JSON.stringify([song(1)]),
    [LIBRARY_META_KEY]: serializeLibraryMeta({ updatedAt: 1000, revision: 2 }),
  };
  const disk = {
    flowsound_favorite_songs: JSON.stringify([song(1), song(2)]),
    [LIBRARY_META_KEY]: serializeLibraryMeta({ updatedAt: 2000, revision: 3 }),
  };
  const r = reconcileLibrarySnapshots(local, disk);
  assert.equal(r.action, "use-disk");
  assert.deepEqual(
    JSON.parse(r.snapshot.flowsound_favorite_songs).map((s) => s.id),
    [1, 2]
  );

  // 同时间戳比较 revision
  const diskSameTs = {
    ...disk,
    [LIBRARY_META_KEY]: serializeLibraryMeta({ updatedAt: 1000, revision: 5 }),
  };
  assert.equal(reconcileLibrarySnapshots(local, diskSameTs).action, "use-disk");
});

test("WebView 时间戳更新时写回磁盘", () => {
  const local = {
    flowsound_favorite_songs: JSON.stringify([song(1), song(3)]),
    [LIBRARY_META_KEY]: serializeLibraryMeta({ updatedAt: 5000, revision: 8 }),
  };
  const disk = {
    flowsound_favorite_songs: JSON.stringify([song(1)]),
    [LIBRARY_META_KEY]: serializeLibraryMeta({ updatedAt: 2000, revision: 3 }),
  };
  const r = reconcileLibrarySnapshots(local, disk);
  assert.equal(r.action, "use-local");
  assert.deepEqual(
    JSON.parse(r.snapshot.flowsound_favorite_songs).map((s) => s.id),
    [1, 3]
  );
});

test("双方缺少 meta 时执行无损增量合并且保留 bilibili 与较高播放次数", () => {
  const local = {
    flowsound_favorite_songs: JSON.stringify([song(1), song(2, "bilibili", "BV1xx411c7mD")]),
    flowsound_playlists: JSON.stringify([{ id: "p1", name: "本地歌单", createdAt: 1, songs: [song(1)] }]),
    flowsound_play_counts: JSON.stringify({ "netease:1": 5, "netease:2": 1 }),
  };
  const disk = {
    flowsound_favorite_songs: JSON.stringify([song(1), song(3, "qq", "mid3")]),
    flowsound_playlists: JSON.stringify([
      { id: "p1", name: "本地歌单", createdAt: 1, songs: [song(1), song(4)] },
      { id: "p2", name: "磁盘歌单", createdAt: 2, songs: [song(5)] },
    ]),
    flowsound_play_counts: JSON.stringify({ "netease:1": 2, "netease:3": 9 }),
  };
  const r = reconcileLibrarySnapshots(local, disk, 9999);
  assert.equal(r.action, "merged");
  const favs = JSON.parse(r.snapshot.flowsound_favorite_songs);
  assert.equal(favs.length, 3);
  assert.ok(favs.some((s) => s.platform === "bilibili"));
  const pls = JSON.parse(r.snapshot.flowsound_playlists);
  assert.equal(pls.length, 2);
  assert.equal(pls[0].songs.length, 2);
  const counts = JSON.parse(r.snapshot.flowsound_play_counts);
  assert.equal(counts["netease:1"], 5);
  assert.equal(counts["netease:3"], 9);
  assert.deepEqual(JSON.parse(r.snapshot[LIBRARY_META_KEY]), { updatedAt: 9999, revision: 1 });
});
