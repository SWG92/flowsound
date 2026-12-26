import { useEffect, useRef } from "react";
import { audioPlayer } from "@/lib/audio-player";

type RGB = [number, number, number];

interface BlobState {
  color: RGB;
  target: RGB;
  baseX: number;
  baseY: number;
  rx: number;
  ry: number;
  speedX: number;
  speedY: number;
  phase: number;
  peak: number;
}

const DEFAULT_PALETTE: [RGB, RGB, RGB, RGB] = [
  [44, 62, 156],
  [112, 48, 158],
  [168, 44, 96],
  [24, 112, 148],
];

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function hslToRgb(h: number, s: number, l: number): RGB {
  const hue = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0, g = 0, b = 0;
  if (hue < 60) [r, g, b] = [c, x, 0];
  else if (hue < 120) [r, g, b] = [x, c, 0];
  else if (hue < 180) [r, g, b] = [0, c, x];
  else if (hue < 240) [r, g, b] = [0, x, c];
  else if (hue < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [
    Math.round((r + m) * 255),
    Math.round((g + m) * 255),
    Math.round((b + m) * 255),
  ];
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l];
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
  else if (max === gn) h = ((bn - rn) / d + 2) * 60;
  else h = ((rn - gn) / d + 4) * 60;
  return [h, s, l];
}

/** 修正米色/浅黄封面在压暗后落入浑浊橄榄绿区间的问题，向琥珀暖金偏移 */
function cleanAmbientHue(h: number): number {
  const hue = ((h % 360) + 360) % 360;
  if (hue >= 42 && hue <= 78) {
    const t = (hue - 42) / 36;
    return 30 + t * 12;
  }
  return hue;
}

/** 强化色彩饱和度与明暗层次对比，避免四团光晕混叠成灰褐色雾面 */
function harmonizePalette(seeds: RGB[], seedKey: string): [RGB, RGB, RGB, RGB] {
  const hash = hashString(seedKey || "flowsound");
  const baseShift = ((hash % 360) / 360) * 16 - 8;
  const first = seeds[0] ?? DEFAULT_PALETTE[0];
  const [rawH, bs, bl] = rgbToHsl(first[0], first[1], first[2]);
  const bh = cleanAmbientHue(rawH);
  const primarySat = Math.max(0.54, Math.min(0.88, bs * 1.32 + 0.16));
  const primaryLit = Math.max(0.30, Math.min(0.48, bl * 0.85 + 0.10));

  const out: RGB[] = [];
  const offsets = [0, 38, -48, 146];
  const litScale = [1.0, 0.92, 0.78, 0.84];
  for (let i = 0; i < 4; i++) {
    const src = seeds[i];
    if (src && seeds.length >= 2) {
      const [sh, s, l] = rgbToHsl(src[0], src[1], src[2]);
      const ch = cleanAmbientHue(sh);
      const sat = Math.max(0.50, Math.min(0.90, s * 1.34 + 0.16));
      const lit = Math.max(0.22, Math.min(0.46, (l * 0.82 + 0.09) * litScale[i]));
      const dist = Math.min(Math.abs(ch - bh), 360 - Math.abs(ch - bh));
      const hue = i === 0 ? ch : dist < 18 ? cleanAmbientHue(ch + offsets[i] + baseShift) : ch;
      out.push(hslToRgb(hue, sat, lit));
    } else {
      const hue = cleanAmbientHue(bh + offsets[i] + baseShift);
      const sat = i === 3 ? Math.max(0.46, primarySat * 0.86) : primarySat;
      const lit = Math.max(0.22, primaryLit * litScale[i]);
      out.push(hslToRgb(hue, sat, lit));
    }
  }
  return out as [RGB, RGB, RGB, RGB];
}

function fallbackPaletteFor(key: string): [RGB, RGB, RGB, RGB] {
  if (!key) return DEFAULT_PALETTE;
  const h = cleanAmbientHue(hashString(key) % 360);
  return [
    hslToRgb(h, 0.68, 0.38),
    hslToRgb(cleanAmbientHue(h + 42), 0.72, 0.34),
    hslToRgb(cleanAmbientHue(h - 52), 0.62, 0.27),
    hslToRgb(cleanAmbientHue(h + 148), 0.56, 0.30),
  ];
}

function extractPaletteFromImage(url: string): Promise<[RGB, RGB, RGB, RGB]> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    const timer = window.setTimeout(() => resolve(fallbackPaletteFor(url)), 2600);

    img.onload = () => {
      window.clearTimeout(timer);
      try {
        const size = 28;
        const c = document.createElement("canvas");
        c.width = size;
        c.height = size;
        const ctx = c.getContext("2d");
        if (!ctx) {
          resolve(fallbackPaletteFor(url));
          return;
        }
        ctx.drawImage(img, 0, 0, size, size);
        const data = ctx.getImageData(0, 0, size, size).data;

        const buckets = new Map<number, { r: number; g: number; b: number; w: number; n: number }>();
        for (let i = 0; i < data.length; i += 4) {
          const a = data[i + 3];
          if (a < 180) continue;
          const r = data[i], g = data[i + 1], b = data[i + 2];
          const [, s, l] = rgbToHsl(r, g, b);
          if (l < 0.07 || l > 0.92) continue;
          const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
          // 高色度像素赋予更高权重，避免大面积白底或米色纸面吞没封面点睛色
          const midToneBias = 1 - Math.min(0.65, Math.abs(l - 0.48) * 1.15);
          const weight = (0.12 + Math.pow(s, 1.35) * 3.4) * midToneBias;
          const cur = buckets.get(key) ?? { r: 0, g: 0, b: 0, w: 0, n: 0 };
          cur.r += r * weight;
          cur.g += g * weight;
          cur.b += b * weight;
          cur.w += weight;
          cur.n += 1;
          buckets.set(key, cur);
        }

        const ranked = [...buckets.values()]
          .sort((a, b) => b.w - a.w)
          .map((x): RGB => [Math.round(x.r / x.w), Math.round(x.g / x.w), Math.round(x.b / x.w)]);

        const picked: RGB[] = [];
        for (const col of ranked) {
          const far = picked.every(
            (p) => Math.hypot(col[0] - p[0], col[1] - p[1], col[2] - p[2]) > 46
          );
          if (far) picked.push(col);
          if (picked.length >= 4) break;
        }
        if (picked.length === 0) {
          resolve(fallbackPaletteFor(url));
          return;
        }
        resolve(harmonizePalette(picked, url));
      } catch {
        resolve(fallbackPaletteFor(url));
      }
    };

    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(fallbackPaletteFor(url));
    };

    img.src = url;
  });
}

/** 从专辑封面主色中提取高明度、和谐发光的歌词波峰与进度条光晕色 */
function deriveGlowAccent(palette: [RGB, RGB, RGB, RGB]): RGB {
  const [h0, s0] = rgbToHsl(palette[0][0], palette[0][1], palette[0][2]);
  const [h1, s1] = rgbToHsl(palette[1][0], palette[1][1], palette[1][2]);
  const pickH = s1 > s0 ? h1 : h0;
  const pickS = Math.max(s0, s1);
  const hue = cleanAmbientHue(pickH);
  const sat = Math.max(0.62, Math.min(0.88, pickS * 1.15 + 0.14));
  return hslToRgb(hue, sat, 0.78);
}

interface ImmersiveBgProps {
  coverUrl: string | null;
  playing: boolean;
  onGlowChange?: (rgb: RGB) => void;
}

/**
 * 深邃空间流光 Canvas 底幕：
 * - 高色度优先提取封面主色与点睛色，保留深黑负空间以凸显纯白发光歌词；
 * - 五团流体极光分层缓动，随低频能量轻柔呼吸并输出和谐发光主色。
 */
export function ImmersiveBg({ coverUrl, playing, onGlowChange }: ImmersiveBgProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const playingRef = useRef(playing);
  const targetsRef = useRef<[RGB, RGB, RGB, RGB]>(DEFAULT_PALETTE);
  const onGlowChangeRef = useRef(onGlowChange);

  playingRef.current = playing;
  onGlowChangeRef.current = onGlowChange;

  useEffect(() => {
    let active = true;
    if (!coverUrl) {
      targetsRef.current = DEFAULT_PALETTE;
      onGlowChangeRef.current?.(deriveGlowAccent(DEFAULT_PALETTE));
      return;
    }
    void extractPaletteFromImage(coverUrl).then((palette) => {
      if (active) {
        targetsRef.current = palette;
        onGlowChangeRef.current?.(deriveGlowAccent(palette));
      }
    });
    return () => {
      active = false;
    };
  }, [coverUrl]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reducedMotion =
      typeof window !== "undefined" &&
      (window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
        document.documentElement.classList.contains("performance"));

    const init = targetsRef.current;
    const blobs: BlobState[] = [
      { color: [...init[0]], target: init[0], baseX: 0.24, baseY: 0.44, rx: 0.52, ry: 0.58, speedX: 0.00021, speedY: 0.00017, phase: 0.0, peak: 0.62 },
      { color: [...init[1]], target: init[1], baseX: 0.76, baseY: 0.22, rx: 0.48, ry: 0.46, speedX: -0.00019, speedY: 0.00022, phase: 1.8, peak: 0.48 },
      { color: [...init[2]], target: init[2], baseX: 0.66, baseY: 0.82, rx: 0.50, ry: 0.50, speedX: 0.00016, speedY: -0.00018, phase: 3.5, peak: 0.44 },
      { color: [...init[3]], target: init[3], baseX: 0.14, baseY: 0.16, rx: 0.42, ry: 0.44, speedX: -0.00015, speedY: -0.00020, phase: 5.0, peak: 0.38 },
      { color: [...init[1]], target: init[1], baseX: 0.48, baseY: 0.50, rx: 0.44, ry: 0.42, speedX: 0.00014, speedY: -0.00016, phase: 2.6, peak: 0.24 },
    ];
    let freqBuf: Uint8Array<ArrayBuffer> | null = null;
    let smoothBass = 0.18;
    let t = 0;
    let raf = 0;

    const resize = () => {
      const w = Math.max(320, Math.round(window.innerWidth * 0.52));
      const h = Math.max(200, Math.round(window.innerHeight * 0.52));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
    };
    resize();
    window.addEventListener("resize", resize);

    const drawFrame = (now: number) => {
      if (typeof document !== "undefined" && document.hidden) {
        raf = 0;
        return;
      }
      const w = canvas.width;
      const h = canvas.height;
      const isPlaying = playingRef.current;
      const targets = targetsRef.current;

      let bassTarget = isPlaying ? 0.28 : 0.10;
      if (isPlaying && !reducedMotion) {
        const analyser = audioPlayer.ensureVisualizerAnalyser();
        if (analyser) {
          if (!freqBuf || freqBuf.length !== analyser.frequencyBinCount) {
            freqBuf = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
          }
          analyser.getByteFrequencyData(freqBuf);
          const n = Math.max(1, Math.floor(freqBuf.length * 0.22));
          let sum = 0;
          for (let i = 0; i < n; i++) sum += freqBuf[i];
          const norm = sum / (n * 255);
          if (norm > 0.02) bassTarget = Math.min(1, norm * 1.12 + 0.12);
        }
      }
      smoothBass += (bassTarget - smoothBass) * 0.055;

      // 深黑丝绒底色，确保歌词区拥有极高明暗对比与纯净沉浸黑度
      const base = ctx.createLinearGradient(0, 0, w, h);
      const c0 = blobs[0].color;
      const c2 = blobs[2].color;
      base.addColorStop(0, `rgb(${Math.round(c0[0] * 0.12 + 5)}, ${Math.round(c0[1] * 0.12 + 6)}, ${Math.round(c0[2] * 0.14 + 11)})`);
      base.addColorStop(0.55, "rgb(6, 7, 12)");
      base.addColorStop(1, `rgb(${Math.round(c2[0] * 0.10 + 4)}, ${Math.round(c2[1] * 0.10 + 5)}, ${Math.round(c2[2] * 0.12 + 9)})`);
      ctx.globalCompositeOperation = "source-over";
      ctx.fillStyle = base;
      ctx.fillRect(0, 0, w, h);

      ctx.globalCompositeOperation = "screen";
      for (let i = 0; i < blobs.length; i++) {
        const b = blobs[i];
        b.target = targets[i === 4 ? 1 : i];
        const lerpRate = reducedMotion ? 1 : 0.035;
        b.color[0] += (b.target[0] - b.color[0]) * lerpRate;
        b.color[1] += (b.target[1] - b.color[1]) * lerpRate;
        b.color[2] += (b.target[2] - b.color[2]) * lerpRate;

        const driftX = Math.sin(now * b.speedX + b.phase) * 0.10;
        const driftY = Math.cos(now * b.speedY + b.phase * 1.3) * 0.09;
        const cx = (b.baseX + driftX) * w;
        const cy = (b.baseY + driftY) * h;
        const breath = 1 + smoothBass * (i === 0 ? 0.15 : 0.09) + Math.sin(t * 0.5 + b.phase) * 0.045;
        const rad = Math.max(w * b.rx, h * b.ry) * breath;

        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
        const r = Math.round(b.color[0]);
        const gr = Math.round(b.color[1]);
        const bl = Math.round(b.color[2]);
        const peak = Math.min(0.84, b.peak + smoothBass * 0.14);
        g.addColorStop(0, `rgba(${r}, ${gr}, ${bl}, ${peak.toFixed(3)})`);
        g.addColorStop(0.38, `rgba(${r}, ${gr}, ${bl}, ${(peak * 0.44).toFixed(3)})`);
        g.addColorStop(0.72, `rgba(${r}, ${gr}, ${bl}, ${(peak * 0.12).toFixed(3)})`);
        g.addColorStop(1, `rgba(${r}, ${gr}, ${bl}, 0)`);
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
      }

      ctx.globalCompositeOperation = "source-over";
      if (!reducedMotion && !(typeof document !== "undefined" && document.hidden)) {
        t += isPlaying ? 0.016 : 0.005;
        raf = requestAnimationFrame(drawFrame);
      } else {
        raf = 0;
      }
    };

    const onVisibility = () => {
      if (typeof document === "undefined") return;
      if (document.hidden) {
        if (raf) {
          cancelAnimationFrame(raf);
          raf = 0;
        }
      } else if (!reducedMotion && !raf) {
        raf = requestAnimationFrame(drawFrame);
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    drawFrame(performance.now());

    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("resize", resize);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 w-full h-full object-cover"
    />
  );
}
