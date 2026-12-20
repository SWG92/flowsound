import test from "node:test";
import assert from "node:assert/strict";
import "./register-ts.mjs";
const { applyMerge, exportBackup, parseBackup, previewMerge, readLibrary } = await import("@/lib/library-backup");
const { MAX_HISTORY, STORAGE_KEYS } = await import("@/lib/constants");

const track = (id) => ({
  id, name: `歌曲${id}`, artists: [{ id: 10, name: "歌手" }],
  album: { id: 2, name: "专辑", picUrl: "https://p1.music.126.net/a.jpg" }, duration: 60000,
});
const backup = (data) => parseBackup(JSON.stringify({ magic: "flowsound-backup", ...data }));
const ids = (songs) => songs.map((s) => s.id);

function mockStorage(initial = {}) {
  const values = new Map(Object.entries(initial).map(([key, value]) => [key, JSON.stringify(value)]));
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
}

test("导出只包含音乐库字段和生效的黑名单，移除临时播放链接", () => {
  const storage = mockStorage({
    [STORAGE_KEYS.favorites]: [{ ...track(1), url: "https://stream.example/secret" }],
    flowsound_blacklist: [3],
    flowsound_blacklist_songs: [track(2), track(3)],
    [STORAGE_KEYS.searchHistory]: ["private"],
  });
  const text = exportBackup(readLibrary(storage).data);
  assert.doesNotMatch(text, /secret|private/);
  const parsed = parseBackup(text);
  assert.equal(parsed.legacyBlacklist, false);
  assert.deepEqual(ids(parsed.data.flowsound_blacklist_songs), [3]);
  const clean = mockStorage();
  const local = readLibrary(clean);
  const merge = previewMerge(local.data, parsed, MAX_HISTORY);
  applyMerge(clean, local, merge.data);
  assert.deepEqual(JSON.parse(clean.getItem("flowsound_blacklist")), [3]);
  assert.deepEqual(JSON.parse(clean.getItem(STORAGE_KEYS.favorites)), [track(1)]);
});

test("旧备份缺少黑名单生效 ID，需主动选择恢复", () => {
  const parsed = backup({ flowsound_blacklist_songs: [track(2), track(2), track(3)] });
  const { data } = readLibrary(mockStorage());
  assert.equal(parsed.legacyBlacklist, true);
  assert.equal(previewMerge(data, parsed, MAX_HISTORY).hasChanges, false);
  const enabled = previewMerge(data, parsed, MAX_HISTORY, true);
  assert.deepEqual(enabled.data.flowsound_blacklist, [2, 3]);
  assert.equal(enabled.changes.blacklist, 2);
});

test("同名或同 ID 歌单增量合并，保留顺序与本机名称，重复导入不重复计数", () => {
  const storage = mockStorage({
    [STORAGE_KEYS.playlists]: [{ id: "a", name: "我的", songs: [track(1)], createdAt: 5 }],
    [STORAGE_KEYS.favorites]: [track(2)],
    [STORAGE_KEYS.playCounts]: { 1: 7, 2: 1 },
    [STORAGE_KEYS.theme]: "dark",
  });
  const parsed = backup({
    [STORAGE_KEYS.playlists]: [
      { id: "a", name: "旧名称", songs: [track(2), track(1)] },
      { id: "b", name: "我的", songs: [track(3), track(2)] },
      { id: "c", name: "新建", songs: [] },
    ],
    [STORAGE_KEYS.favorites]: [track(1), track(2), track(1)],
    [STORAGE_KEYS.playCounts]: { 1: 3, 2: 9, 3: 1 },
    [STORAGE_KEYS.theme]: "light",
  });
  const local = readLibrary(storage);
  const result = previewMerge(local.data, parsed, MAX_HISTORY);
  assert.deepEqual(result.changes, { playlists: 1, tracks: 2, favorites: 1, history: 0, blacklist: 0, counts: 2 });
  assert.deepEqual(ids(local.data.flowsound_playlists[0].songs), [1]);
  applyMerge(storage, local, result.data);
  const { data } = readLibrary(storage);
  assert.equal(data.flowsound_playlists[0].name, "我的");
  assert.deepEqual(ids(data.flowsound_playlists[0].songs), [1, 2, 3]);
  assert.deepEqual(ids(data.flowsound_favorite_songs), [2, 1]);
  assert.deepEqual(data.flowsound_play_counts, { 1: 7, 2: 9, 3: 1 });
  assert.equal(storage.getItem(STORAGE_KEYS.theme), '"dark"');
  assert.equal(previewMerge(data, parsed, MAX_HISTORY).hasChanges, false);
});

test("历史优先保留本机记录并遵守上限，听歌次数更新取较大值", () => {
  const { data } = readLibrary(mockStorage({
    [STORAGE_KEYS.history]: Array.from({ length: MAX_HISTORY - 1 }, (_, i) => track(i + 1)),
    [STORAGE_KEYS.playCounts]: Object.fromEntries(Array.from({ length: 299 }, (_, i) => [i + 1, 1])),
  }));
  const merged = previewMerge(data, backup({
    [STORAGE_KEYS.history]: [track(1), track(999), track(998)],
    [STORAGE_KEYS.playCounts]: { 1: 2, 999: 30, 998: 10 },
  }), MAX_HISTORY);
  assert.equal(merged.data.flowsound_history.length, MAX_HISTORY);
  assert.equal(merged.data.flowsound_history.at(-1).id, 999);
  assert.equal(merged.data.flowsound_play_counts[1], 2);
  assert.equal(merged.data.flowsound_play_counts[999], 30);
  assert.equal(merged.data.flowsound_play_counts[998], undefined);
});

test("拒绝不可识别的文件、错误字段及无效计数，清理外部链接", () => {
  assert.throws(() => parseBackup("{"));
  for (const bad of [
    { magic: "other" }, { version: 3 }, { flowsound_history: null },
    { flowsound_playlists: [{ id: "a", name: "测试", songs: [null] }] },
    { flowsound_favorite_songs: [{ ...track(1), artists: [1] }] },
    { flowsound_history: [{ ...track(1), platform: "qq", platformId: "x&key=1" }] },
    { flowsound_play_counts: { constructor: 4 } }, { flowsound_play_counts: { 2: -1 } },
  ]) assert.throws(() => backup(bad));
  const parsed = backup({ flowsound_history: [
    { ...track(1), album: { picUrl: "https://qq.com.example.org/a" } },
    { ...track(2), album: { picUrl: "data:text/html,abc" } },
  ] });
  assert.deepEqual(parsed.data.flowsound_history.map((s) => s.album.picUrl), ["", ""]);
});

test("预览后本机发生变化就中止，空间不足时撤销之前的写入", () => {
  const storage = mockStorage({ [STORAGE_KEYS.favorites]: [track(1)] });
  const local = readLibrary(storage);
  const merge = previewMerge(local.data, backup({
    [STORAGE_KEYS.playlists]: [{ id: "a", name: "新歌单", songs: [] }],
    [STORAGE_KEYS.favorites]: [track(2)],
    [STORAGE_KEYS.history]: [track(3)],
  }), MAX_HISTORY);
  storage.setItem(STORAGE_KEYS.history, "[]");
  assert.throws(() => applyMerge(storage, local, merge.data), /已变化/);
  storage.removeItem(STORAGE_KEYS.history);
  const before = new Map(storage.values);
  const set = storage.setItem;
  storage.setItem = (key, value) => {
    if (key === STORAGE_KEYS.history) throw new Error("QuotaExceededError");
    set(key, value);
  };
  assert.throws(() => applyMerge(storage, local, merge.data), /已撤销/);
  assert.deepEqual(storage.values, before);
});

test("支持平台与原生 ID 组合键的黑名单、计数与跨平台同数字 ID 备份合并", () => {
  const netease = track(10);
  const qq = { ...track(10), platform: "qq", platformId: "001qq" };
  const storage = mockStorage({
    [STORAGE_KEYS.favorites]: [netease],
    flowsound_blacklist: ["qq:001qq"],
    flowsound_blacklist_songs: [qq],
    [STORAGE_KEYS.playCounts]: { "netease:10": 5 },
  });
  const text = exportBackup(readLibrary(storage).data);
  const parsed = parseBackup(text);
  assert.deepEqual(parsed.data.flowsound_blacklist, ["qq:001qq"]);
  assert.equal(parsed.data.flowsound_blacklist_songs.length, 1);

  const local = readLibrary(mockStorage({
    [STORAGE_KEYS.favorites]: [qq],
    [STORAGE_KEYS.playCounts]: { "qq:001qq": 3 },
  }));
  const merged = previewMerge(local.data, parsed, MAX_HISTORY);
  assert.equal(merged.data.flowsound_favorite_songs.length, 2);
  assert.deepEqual(merged.data.flowsound_blacklist, ["qq:001qq"]);
  assert.deepEqual(merged.data.flowsound_play_counts, { "qq:001qq": 3, "netease:10": 5 });
});
