import test from "node:test";
import assert from "node:assert/strict";
import "./register-ts.mjs";

const { applySelection, selectAll, pruneSelection, EMPTY_SELECTION } = await import("@/lib/track-selection");

const keys = ["a", "b", "c", "d", "e"];
const sorted = (s) => [...s.keys].sort();

test("多选：Ctrl 切换、Shift 区间（含反向）与 only 单选", () => {
  let s = applySelection(EMPTY_SELECTION, keys, 1, "toggle");
  assert.deepEqual(sorted(s), ["b"]);
  assert.equal(s.anchor, 1);

  s = applySelection(s, keys, 3, "range");
  assert.deepEqual(sorted(s), ["b", "c", "d"]);
  assert.equal(s.anchor, 1, "区间选择保持锚点不变");

  s = applySelection(s, keys, 0, "range");
  assert.deepEqual(sorted(s), ["a", "b", "c", "d"], "反向区间并入已选");

  s = applySelection(s, keys, 2, "toggle");
  assert.deepEqual(sorted(s), ["a", "b", "d"]);
  assert.equal(s.anchor, 2);

  s = applySelection(s, keys, 4, "only");
  assert.deepEqual(sorted(s), ["e"]);

  // 无锚点时 Shift 退化为切换
  s = applySelection(EMPTY_SELECTION, keys, 2, "range");
  assert.deepEqual(sorted(s), ["c"]);

  // 越界下标不改变状态
  assert.equal(applySelection(s, keys, 99, "toggle"), s);
});

test("多选：全选与列表变化后裁剪失效项，无变化时返回原对象", () => {
  const all = selectAll(keys);
  assert.equal(all.keys.size, 5);

  const same = pruneSelection(all, keys);
  assert.equal(same, all);

  const pruned = pruneSelection({ keys: new Set(["a", "c", "z"]), anchor: 4 }, ["a", "b", "c"]);
  assert.deepEqual(sorted(pruned), ["a", "c"]);
  assert.equal(pruned.anchor, null);

  assert.equal(pruneSelection(EMPTY_SELECTION, []), EMPTY_SELECTION);
});
