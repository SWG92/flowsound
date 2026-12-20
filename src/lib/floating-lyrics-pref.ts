export interface LyricsColorPreset {
  id: string;
  label: string;
  /** 纯色为 #rrggbb，流光渐变为 "gradient" */
  value: string;
  swatch: string;
  glow: string;
}

export const LYRICS_COLOR_PRESETS: LyricsColorPreset[] = [
  {
    id: "ice",
    label: "冰川白",
    value: "#ffffff",
    swatch: "#ffffff",
    glow: "rgba(56,189,248,0.45)",
  },
  {
    id: "amber",
    label: "暖阳金",
    value: "#fde68a",
    swatch: "#fde68a",
    glow: "rgba(245,158,11,0.45)",
  },
  {
    id: "sakura",
    label: "樱花粉",
    value: "#fda4af",
    swatch: "#fda4af",
    glow: "rgba(244,63,94,0.45)",
  },
  {
    id: "cyan",
    label: "晴空青",
    value: "#67e8f9",
    swatch: "#67e8f9",
    glow: "rgba(6,182,212,0.45)",
  },
  {
    id: "violet",
    label: "丁香紫",
    value: "#c4b5fd",
    swatch: "#c4b5fd",
    glow: "rgba(139,92,246,0.48)",
  },
  {
    id: "aurora",
    label: "流光渐变",
    value: "gradient",
    swatch: "linear-gradient(135deg, #ff7aa2 0%, #c4b5fd 52%, #67e8f9 100%)",
    glow: "rgba(196,181,253,0.45)",
  },
];

export const LYRICS_SIZE_PRESETS = [
  { label: "小", size: 20 },
  { label: "标准", size: 26 },
  { label: "大", size: 32 },
  { label: "超大", size: 38 },
] as const;

export const LYRICS_SIZE_MIN = 16;
export const LYRICS_SIZE_MAX = 40;

export interface FloatingLyricsPref {
  size: number;
  /** "#rrggbb" 自定义/预设色值，或 "gradient" 表示流光渐变 */
  color: string;
}

const PREF_KEY = "flowsound_floating_lyrics_pref_v2";
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function clampLyricsSize(n: unknown, fallback = 26): number {
  const num = Number(n);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(LYRICS_SIZE_MIN, Math.min(LYRICS_SIZE_MAX, Math.round(num)));
}

export function normalizeLyricsColor(raw: unknown): string {
  if (raw === "gradient") return "gradient";
  if (typeof raw === "string" && HEX_COLOR_RE.test(raw.trim())) {
    return raw.trim().toLowerCase();
  }
  return "#ffffff";
}

export function loadFloatingLyricsPref(defaultSize = 26): FloatingLyricsPref {
  try {
    const raw = localStorage.getItem(PREF_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<FloatingLyricsPref>;
      return {
        size: clampLyricsSize(p.size, defaultSize),
        color: normalizeLyricsColor(p.color),
      };
    }
  } catch { /* ignore */ }
  return { size: defaultSize, color: "#ffffff" };
}

export function saveFloatingLyricsPref(pref: FloatingLyricsPref): void {
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify(pref));
  } catch { /* ignore */ }
}

export function lyricsTextStyle(pref: FloatingLyricsPref): {
  className: string;
  style: React.CSSProperties;
} {
  if (pref.color === "gradient") {
    return {
      className:
        "bg-gradient-to-r from-[#ff7aa2] via-[#c4b5fd] to-[#67e8f9] bg-clip-text text-transparent",
      style: {
        fontSize: pref.size,
        filter: "drop-shadow(0 2px 6px rgba(0,0,0,0.92)) drop-shadow(0 0 2px rgba(0,0,0,0.95))",
      },
    };
  }
  const preset = LYRICS_COLOR_PRESETS.find((c) => c.value === pref.color);
  const glow = preset?.glow ?? "rgba(0,0,0,0.45)";
  return {
    className: "",
    style: {
      fontSize: pref.size,
      color: pref.color,
      textShadow: `0 2px 10px rgba(0,0,0,0.92), 0 0 2px rgba(0,0,0,0.98), 0 0 18px ${glow}`,
    },
  };
}
