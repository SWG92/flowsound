/** 列表多选的纯逻辑：Ctrl/⌘ 单选切换、Shift 区间选择、全选与列表变化后的裁剪 */

export interface SelectionState {
  keys: ReadonlySet<string>;
  /** Shift 区间选择的锚点（列表下标） */
  anchor: number | null;
}

export type SelectGesture = "toggle" | "range" | "only";

export const EMPTY_SELECTION: SelectionState = { keys: new Set(), anchor: null };

export function applySelection(
  state: SelectionState,
  orderedKeys: readonly string[],
  index: number,
  gesture: SelectGesture
): SelectionState {
  const key = orderedKeys[index];
  if (key === undefined) return state;

  if (gesture === "only") return { keys: new Set([key]), anchor: index };

  if (gesture === "range" && state.anchor !== null && orderedKeys[state.anchor] !== undefined) {
    const next = new Set(state.keys);
    const [from, to] = state.anchor <= index ? [state.anchor, index] : [index, state.anchor];
    for (let i = from; i <= to; i++) next.add(orderedKeys[i]);
    return { keys: next, anchor: state.anchor };
  }

  const next = new Set(state.keys);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return { keys: next, anchor: index };
}

export function selectAll(orderedKeys: readonly string[]): SelectionState {
  return { keys: new Set(orderedKeys), anchor: null };
}

/** 列表内容变化（筛选、删除）后剔除已不在列表中的选中项；无变化时返回原对象避免多余渲染 */
export function pruneSelection(state: SelectionState, orderedKeys: readonly string[]): SelectionState {
  if (state.keys.size === 0) return state;
  const present = new Set(orderedKeys);
  let changed = false;
  const next = new Set<string>();
  for (const k of state.keys) {
    if (present.has(k)) next.add(k);
    else changed = true;
  }
  const anchor = state.anchor !== null && state.anchor < orderedKeys.length ? state.anchor : null;
  if (!changed && anchor === state.anchor) return state;
  return { keys: next, anchor };
}
