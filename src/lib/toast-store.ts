import { create } from "zustand";
import { TOAST_DURATION } from "./constants";

export type ToastType = "success" | "error" | "warning" | "info";

export interface Toast {
  id: string;
  message: string;
  type: ToastType;
}

interface ToastStore {
  toasts: Toast[];
  showToast: (message: string, type?: ToastType) => void;
  removeToast: (id: string) => void;
}

const MAX_VISIBLE_TOASTS = 1;
const timers = new Map<string, ReturnType<typeof setTimeout>>();

function scheduleDismiss(id: string, remove: (id: string) => void) {
  const prev = timers.get(id);
  if (prev) clearTimeout(prev);
  timers.set(
    id,
    setTimeout(() => {
      timers.delete(id);
      remove(id);
    }, TOAST_DURATION),
  );
}

export const useToastStore = create<ToastStore>((set, get) => ({
  toasts: [],

  showToast: (message: string, type: ToastType = "info") => {
    const existing = get().toasts.find((t) => t.message === message && t.type === type);
    if (existing) {
      // 同内容提示合并刷新，避免连续点击不可播曲目时堆叠多条相同横幅
      scheduleDismiss(existing.id, get().removeToast);
      set((state) => ({
        toasts: [...state.toasts.filter((t) => t.id !== existing.id), existing],
      }));
      return;
    }

    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const toast: Toast = { id, message, type };

    set((state) => {
      const next = [...state.toasts, toast];
      while (next.length > MAX_VISIBLE_TOASTS) {
        const dropped = next.shift();
        if (dropped) {
          const t = timers.get(dropped.id);
          if (t) clearTimeout(t);
          timers.delete(dropped.id);
        }
      }
      return { toasts: next };
    });

    scheduleDismiss(id, get().removeToast);
  },

  removeToast: (id: string) => {
    const t = timers.get(id);
    if (t) {
      clearTimeout(t);
      timers.delete(id);
    }
    set((state) => ({ toasts: state.toasts.filter((item) => item.id !== id) }));
  },
}));
