import { useCallback, useEffect, useMemo, useState } from "react";
import { songKey } from "@/lib/song-list";
import { usePlayerStore } from "@/lib/store";
import {
  applySelection,
  EMPTY_SELECTION,
  pruneSelection,
  selectAll as selectAllKeys,
  type SelectionState,
} from "@/lib/track-selection";
import type { Song } from "@/lib/types";

function isEditableTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  return el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
}

function hasBlockingOverlay(): boolean {
  const s = usePlayerStore.getState();
  if (s.showFullPlayer || s.showQueue || s.pendingDownloadSong || s.pendingBatchDownload) {
    return true;
  }
  return Boolean(
    document.querySelector('[aria-modal="true"], [data-context-menu="true"]')
  );
}

/**
 * 歌曲列表多选：
 * - Ctrl/⌘ + 点击切换单曲，Shift + 点击区间选择；
 * - 进入多选模式后单击行即可勾选；
 * - 多选激活时 Ctrl/⌘ + A 全选、Esc 退出（存在全屏播放器、队列抽屉、右键菜单或弹窗时自动让渡按键）。
 */
export function useTrackSelection(visible: Song[], scopeKey?: string) {
  const orderedKeys = useMemo(() => visible.map(songKey), [visible]);
  const [state, setState] = useState<SelectionState>(EMPTY_SELECTION);
  const [selectMode, setSelectMode] = useState(false);

  useEffect(() => {
    setState(EMPTY_SELECTION);
    setSelectMode(false);
  }, [scopeKey]);

  useEffect(() => {
    setState((s) => pruneSelection(s, orderedKeys));
    if (orderedKeys.length === 0) {
      setSelectMode(false);
    }
  }, [orderedKeys]);

  const active = selectMode || state.keys.size > 0;
  const selectedSongs = useMemo(
    () => (state.keys.size ? visible.filter((s) => state.keys.has(songKey(s))) : []),
    [visible, state.keys]
  );
  const allSelected = orderedKeys.length > 0 && state.keys.size === orderedKeys.length;

  const clear = useCallback(() => {
    setState(EMPTY_SELECTION);
    setSelectMode(false);
  }, []);

  const toggleAt = useCallback(
    (index: number) => setState((s) => applySelection(s, orderedKeys, index, "toggle")),
    [orderedKeys]
  );

  const selectAll = useCallback(() => {
    setSelectMode(true);
    setState(selectAllKeys(orderedKeys));
  }, [orderedKeys]);

  const toggleAll = useCallback(() => {
    if (allSelected) setState(EMPTY_SELECTION);
    else selectAll();
  }, [allSelected, selectAll]);

  /** 行点击：返回 true 表示已作为选择手势处理 */
  const handleRowClick = useCallback(
    (index: number, e: React.MouseEvent) => {
      if (e.shiftKey) {
        e.preventDefault();
        setState((s) => applySelection(s, orderedKeys, index, "range"));
        return true;
      }
      if (e.ctrlKey || e.metaKey) {
        setState((s) => applySelection(s, orderedKeys, index, "toggle"));
        return true;
      }
      if (active) {
        setState((s) => applySelection(s, orderedKeys, index, "toggle"));
        return true;
      }
      return false;
    },
    [orderedKeys, active]
  );

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target) || hasBlockingOverlay()) return;
      if (e.key === "Escape") {
        clear();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
        e.preventDefault();
        selectAll();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, clear, selectAll]);

  return {
    active,
    selected: state.keys,
    selectedSongs,
    allSelected,
    enterSelectMode: () => setSelectMode(true),
    clear,
    toggleAt,
    toggleAll,
    handleRowClick,
  };
}
