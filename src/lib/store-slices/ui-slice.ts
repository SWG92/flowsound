import { STORAGE_KEYS } from "../constants";
import type { AccentPreset } from "../types";
import { loadStorage, saveStorage } from "./persist";
import type { SliceCreator, UiSlice } from "./types";

const initTheme = loadStorage<"light" | "dark">(STORAGE_KEYS.theme, "dark");
const initAccent = loadStorage<AccentPreset>(STORAGE_KEYS.accent, "rose");

export const createUiSlice: SliceCreator<UiSlice> = (set) => ({
  showQueue: false,
  showFullPlayer: false,
  theme: initTheme === "light" ? "light" : "dark",
  accent: ["rose", "blue", "amber", "violet"].includes(initAccent) ? initAccent : "rose",
  miniMode: false,

  setShowQueue: (v) => set({ showQueue: v }),
  setShowFullPlayer: (v) => set({ showFullPlayer: v }),
  setTheme: (theme) => {
    saveStorage(STORAGE_KEYS.theme, theme);
    if (typeof document !== "undefined") {
      document.documentElement.classList.toggle("dark", theme === "dark");
      document.documentElement.classList.toggle("light", theme === "light");
    }
    set({ theme });
  },
  setAccent: (accent) => {
    saveStorage(STORAGE_KEYS.accent, accent);
    if (typeof document !== "undefined") {
      document.documentElement.dataset.accent = accent;
    }
    set({ accent });
  },
  setMiniMode: (v) => set({ miniMode: v }),
});
