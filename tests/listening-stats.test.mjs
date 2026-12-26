import "./register-ts.mjs";
import test from "node:test";
import assert from "node:assert/strict";

const saved = new Map();
globalThis.localStorage = {
  getItem: (k) => (saved.has(k) ? saved.get(k) : null),
  setItem: (k, v) => saved.set(k, String(v)),
  removeItem: (k) => saved.delete(k),
  clear: () => saved.clear(),
};

const { computeListeningStats } = await import("@/lib/listening-stats");
const { useEQStore } = await import("@/lib/eq-store");

const mkSong = (id, name, artists, duration, platform = "netease") => ({
  id,
  name,
  artists: artists.map((n, idx) => ({ id: idx + 100, name: n })),
  album: { id: 1, name: "专辑", picUrl: "" },
  duration,
  platform,
  platformId: String(id),
});

test("computeListeningStats 空状态返回零值与 null topTrack", () => {
  const stats = computeListeningStats([], {}, []);
  assert.equal(stats.totalPlays, 0);
  assert.equal(stats.uniqueTracks, 0);
  assert.equal(stats.totalMinutes, 0);
  assert.deepEqual(stats.topArtists, []);
  assert.equal(stats.topTrack, null);
});

test("computeListeningStats 聚合多平台次数、Top3 歌手与循环最多单曲", () => {
  const s1 = mkSong(1, "晴天", ["周杰伦"], 269000, "netease");
  const s2 = mkSong(2, "珊瑚海", ["周杰伦", "梁心颐"], 256000, "qq");
  const s3 = mkSong(3, "十年", ["陈奕迅"], 205000, "kugou");
  const s4 = mkSong(4, "熄灭", ["TC"], 148000, "netease");
  const s5 = mkSong(5, "无时长", ["未知"], Number.NaN, "netease");

  const counts = {
    "netease:1": 5,
    "qq:2": 3,
    "kugou:3": 4,
    "netease:4": 1,
    "netease:5": 2,
    "netease:999": 2, // 不在 history/favorites 中的残留计数也计入 totalPlays
    1: 5, // 重复旧纯数字网易云键不应双算
  };

  const stats = computeListeningStats([s1, s2, s3], counts, [s4, s5]);
  assert.equal(stats.totalPlays, 17);
  assert.equal(stats.uniqueTracks, 6);
  // 269*5 + 256*3 + 205*4 + 148*1 = 1345 + 768 + 820 + 148 = 3081s ≈ 51 min
  assert.equal(stats.totalMinutes, 51);
  assert.equal(stats.topTrack?.song.name, "晴天");
  assert.equal(stats.topTrack?.plays, 5);
  assert.deepEqual(
    stats.topArtists.map((a) => [a.name, a.plays]),
    [
      ["周杰伦", 8],
      ["陈奕迅", 4],
      ["梁心颐", 3],
    ]
  );
});

test("useEQStore loudnessNorm 默认关闭并支持持久化切换", () => {
  assert.equal(useEQStore.getState().loudnessNorm, false);
  useEQStore.getState().toggleLoudnessNorm();
  assert.equal(useEQStore.getState().loudnessNorm, true);
  assert.equal(localStorage.getItem("flowsound_loudness_norm"), "1");
  useEQStore.getState().toggleLoudnessNorm();
  assert.equal(useEQStore.getState().loudnessNorm, false);
  assert.equal(localStorage.getItem("flowsound_loudness_norm"), "0");
});
