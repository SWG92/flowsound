import { useEffect, useRef, type CSSProperties } from "react";
import {
  LYRICS_COLOR_PRESETS,
  lyricsTextStyle,
  type FloatingLyricsPref,
} from "@/lib/floating-lyrics-pref";

export interface FloatingSyllable {
  time: number;
  duration?: number;
  text: string;
}

export interface FloatingKaraokeTextProps {
  text: string;
  syllables?: FloatingSyllable[];
  endTime?: number;
  playing: boolean;
  pref: FloatingLyricsPref;
  getTime: () => number;
  className?: string;
}

const AURORA_STOPS: readonly [number, number, number][] = [
  [255, 122, 162], // #ff7aa2
  [196, 181, 253], // #c4b5fd
  [103, 232, 249], // #67e8f9
];

function lerpRgb(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  t: number
): string {
  const r = Math.round(a[0] + (b[0] - a[0]) * t);
  const g = Math.round(a[1] + (b[1] - a[1]) * t);
  const bl = Math.round(a[2] + (b[2] - a[2]) * t);
  return `rgb(${r},${g},${bl})`;
}

function auroraColorAt(pos: number): string {
  const p = Math.max(0, Math.min(1, pos));
  if (p <= 0.5) return lerpRgb(AURORA_STOPS[0], AURORA_STOPS[1], p * 2);
  return lerpRgb(AURORA_STOPS[1], AURORA_STOPS[2], (p - 0.5) * 2);
}

/**
 * 双端悬浮歌词毫秒级逐字流光渲染器（独立零 Store / 零 AudioPlayer 依赖，确保 `?window=lyrics` 保持极小分包）：
 * - 无 `syllables` 时退化为单层 `<p>` + `lyricsTextStyle(pref)`；
 * - 有 `syllables` 时单层 `<span>` 直接通过 `requestAnimationFrame` 更新 CSS 变量 `--fp` 与 `--lift`（零 React 重渲染）。
 */
export function FloatingKaraokeText({
  text,
  syllables,
  endTime,
  playing,
  pref,
  getTime,
  className,
}: FloatingKaraokeTextProps) {
  const wrapRef = useRef<HTMLParagraphElement>(null);
  const hasSyllables = !!syllables && syllables.length > 0;

  useEffect(() => {
    if (!hasSyllables || !syllables) return;
    const nodes = wrapRef.current?.children;
    if (!nodes?.length) return;

    const reduced =
      typeof window !== "undefined" &&
      (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ||
        document.documentElement.classList.contains("performance"));

    let frame = 0;
    const draw = () => {
      const time = getTime();
      for (let i = 0; i < syllables.length && i < nodes.length; i++) {
        const sy = syllables[i];
        const nextTime = syllables[i + 1]?.time ?? endTime ?? sy.time + 0.42;
        const dur = Math.max(0.06, sy.duration ?? Math.min(1.5, Math.max(0.06, nextTime - sy.time)));
        const p = Math.max(0, Math.min(1, (time - sy.time) / dur));
        const el = nodes[i] as HTMLElement;
        el.style.setProperty("--fp", `${(p * 100).toFixed(1)}%`);
        el.style.setProperty("--feather", p > 0 && p < 1 ? "10%" : "0%");
        const lift =
          reduced || p <= 0
            ? 0
            : p < 1
              ? -1.4 * Math.sin(p * Math.PI * 0.76)
              : -0.3;
        el.style.setProperty("--lift", `${lift.toFixed(2)}px`);
      }
      if (playing && typeof requestAnimationFrame === "function") {
        frame = requestAnimationFrame(draw);
      }
    };

    draw();
    return () => {
      if (frame && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(frame);
      }
    };
  }, [hasSyllables, syllables, endTime, playing, pref.color, pref.size, getTime]);

  if (!hasSyllables || !syllables) {
    const textVisual = lyricsTextStyle(pref);
    return (
      <p
        className={`${className ?? ""} ${textVisual.className}`.trim()}
        style={textVisual.style}
      >
        {text}
      </p>
    );
  }

  const isGradient = pref.color === "gradient";
  const preset = isGradient ? undefined : LYRICS_COLOR_PRESETS.find((c) => c.value === pref.color);
  const glowShadow = preset ? ` drop-shadow(0 0 12px ${preset.glow})` : "";
  const containerStyle: CSSProperties = {
    fontSize: pref.size,
    filter: `drop-shadow(0 2px 6px rgba(0,0,0,0.92)) drop-shadow(0 0 2px rgba(0,0,0,0.96))${glowShadow}`,
  };
  const total = syllables.length;
  const unsung = isGradient ? "rgba(255,255,255,0.42)" : "rgba(255,255,255,0.38)";

  return (
    <p ref={wrapRef} className={className} style={containerStyle}>
      {syllables.map((sy, i) => {
        const c0 = isGradient ? auroraColorAt(i / total) : pref.color;
        const c1 = isGradient ? auroraColorAt((i + 1) / total) : pref.color;
        const spanStyle: CSSProperties = {
          display: "inline-block",
          whiteSpace: "pre",
          backgroundImage: `linear-gradient(to right, ${c0} 0%, ${c1} var(--fp, 0%), ${unsung} calc(var(--fp, 0%) + var(--feather, 0%)), ${unsung} 100%)`,
          WebkitBackgroundClip: "text",
          backgroundClip: "text",
          color: "transparent",
          WebkitTextFillColor: "transparent",
          transform: "translate3d(0, var(--lift, 0px), 0)",
          willChange: "transform",
        };
        return (
          <span key={i} style={spanStyle}>
            {sy.text}
          </span>
        );
      })}
    </p>
  );
}
