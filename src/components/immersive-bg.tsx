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
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  alpha: number;
  twinklePhase: number;
  twinkleSpeed: number;
}

const DEFAULT_PALETTE: [RGB, RGB, RGB, RGB] = [
  [36, 48, 128],
  [92, 46, 138],
  [148, 46, 92],
  [26, 98, 132],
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

/** 丰富纯色或过暗封面的配色层次，确保极光背景有电影感明暗呼吸 */
function harmonizePalette(seeds: RGB[], seedKey: string): [RGB, RGB, RGB, RGB] {
  const hash = hashString(seedKey || "flowsound");
  const baseShift = ((hash % 360) / 360) * 18 - 9;
  const first = seeds[0] ?? DEFAULT_PALETTE[0];
  const [bh, bs, bl] = rgbToHsl(first[0], first[1], first[2]);
  const primarySat = Math.max(0.42, Math.min(0.82, bs * 1.18 + 0.12));
  const primaryLit = Math.max(0.28, Math.min(0.50, bl * 0.92 + 0.08));

  const out: RGB[] = [];
  const offsets = [0, 34, -42, 128];
  for (let i = 0; i < 4; i++) {
    const src = seeds[i];
    if (src && seeds.length >= 2) {
      const [h, s, l] = rgbToHsl(src[0], src[1], src[2]);
      const sat = Math.max(0.38, Math.min(0.84, s * 1.15 + 0.12));
      const lit = Math.max(0.24, Math.min(0.48, l * 0.86 + 0.09));
      const dist = Math.min(Math.abs(h - bh), 360 - Math.abs(h - bh));
      const hue = i === 0 ? h : dist < 14 ? h + offsets[i] + baseShift : h;
      out.push(hslToRgb(hue, sat, lit));
    } else {
      const hue = bh + offsets[i] + baseShift;
      const sat = i === 3 ? Math.max(0.35, primarySat * 0.82) : primarySat;
      const lit = i === 2 ? Math.max(0.24, primaryLit * 0.86) : primaryLit;
      out.push(hslToRgb(hue, sat, lit));
    }
  }
  return out as [RGB, RGB, RGB, RGB];
}

function fallbackPaletteFor(key: string): [RGB, RGB, RGB, RGB] {
  if (!key) return DEFAULT_PALETTE;
  const h = hashString(key) % 360;
  return [
    hslToRgb(h, 0.58, 0.34),
    hslToRgb(h + 38, 0.62, 0.32),
    hslToRgb(h - 46, 0.54, 0.28),
    hslToRgb(h + 132, 0.48, 0.30),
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
        const size = 24;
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
          if (l < 0.08 || l > 0.94) continue;
          const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
          const weight = 0.35 + s * 1.65;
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
            (p) => Math.hypot(col[0] - p[0], col[1] - p[1], col[2] - p[2]) > 44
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

function makeParticles(count: number): Particle[] {
  return Array.from({ length: count }, (_, i) => {
    const seed = (i * 9301 + 49297) % 233280;
    const r = (n: number) => ((seed * (n + 1) * 16807) % 2147483647) / 2147483647;
    return {
      x: r(1),
      y: r(2),
      vx: (r(3) - 0.5) * 0.00018,
      vy: -(0.00012 + r(4) * 0.00024),
      radius: 1.4 + r(5) * 3.8,
      alpha: 0.14 + r(6) * 0.34,
      twinklePhase: r(7) * Math.PI * 2,
      twinkleSpeed: 0.012 + r(8) * 0.02,
    };
  });
}

interface ImmersiveBgProps {
  coverUrl: string | null;
  playing: boolean;
}

/**
 * MineRadio / AMLL 风格的流体极光 + 柔光浮光粒子 Canvas 背景：
 * - 从专辑封面自动提取 4 组主色并在切歌时 60fps 平滑插值过渡；
 * - 跟随音频低频能量轻柔呼吸，纯色封面也能呈现丰富层次；
 * - 性能模式或减少动态偏好下自动渲染单帧静态极光。
 */
export function ImmersiveBg({ coverUrl, playing }: ImmersiveBgProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const playingRef = useRef(playing);
  const targetsRef = useRef<[RGB, RGB, RGB, RGB]>(DEFAULT_PALETTE);

  playingRef.current = playing;

  useEffect(() => {
    let active = true;
    if (!coverUrl) {
      targetsRef.current = DEFAULT_PALETTE;
      return;
    }
    void extractPaletteFromImage(coverUrl).then((palette) => {
      if (active) targetsRef.current = palette;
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
      { color: [...init[0]], target: init[0], baseX: 0.22, baseY: 0.32, rx: 0.62, ry: 0.66, speedX: 0.00024, speedY: 0.00019, phase: 0.0 },
      { color: [...init[1]], target: init[1], baseX: 0.78, baseY: 0.28, rx: 0.64, ry: 0.60, speedX: -0.00021, speedY: 0.00023, phase: 1.9 },
      { color: [...init[2]], target: init[2], baseX: 0.68, baseY: 0.76, rx: 0.58, ry: 0.62, speedX: 0.00018, speedY: -0.00020, phase: 3.4 },
      { color: [...init[3]], target: init[3], baseX: 0.28, baseY: 0.78, rx: 0.56, ry: 0.58, speedX: -0.00016, speedY: -0.00022, phase: 4.9 },
    ];
    const particles = makeParticles(24);
    let freqBuf: Uint8Array<ArrayBuffer> | null = null;
    let smoothBass = 0.2;
    let t = 0;
    let raf = 0;

    const resize = () => {
      // 柔和极光不需要全高清像素，0.5x 分辨率即可获得奶油般虚化并大幅降低 GPU 占用
      const w = Math.max(320, Math.round(window.innerWidth * 0.55));
      const h = Math.max(200, Math.round(window.innerHeight * 0.55));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
    };
    resize();
    window.addEventListener("resize", resize);

    const drawFrame = (now: number) => {
      const w = canvas.width;
      const h = canvas.height;
      const isPlaying = playingRef.current;
      const targets = targetsRef.current;

      let bassTarget = isPlaying ? 0.34 : 0.12;
      if (isPlaying && !reducedMotion) {
        const analyser = audioPlayer.ensureVisualizerAnalyser();
        if (analyser) {
          if (!freqBuf || freqBuf.length !== analyser.frequencyBinCount) {
            freqBuf = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
          }
          analyser.getByteFrequencyData(freqBuf);
          const n = Math.max(1, Math.floor(freqBuf.length * 0.25));
          let sum = 0;
          for (let i = 0; i < n; i++) sum += freqBuf[i];
          const norm = sum / (n * 255);
          if (norm > 0.02) bassTarget = Math.min(1, norm * 1.15 + 0.14);
        }
      }
      smoothBass += (bassTarget - smoothBass) * 0.06;

      // 深邃基底渐变
      const base = ctx.createLinearGradient(0, 0, w, h);
      const c0 = blobs[0].color;
      const c2 = blobs[2].color;
      base.addColorStop(0, `rgb(${Math.round(c0[0] * 0.22 + 8)}, ${Math.round(c0[1] * 0.22 + 9)}, ${Math.round(c0[2] * 0.22 + 16)})`);
      base.addColorStop(1, `rgb(${Math.round(c2[0] * 0.18 + 6)}, ${Math.round(c2[1] * 0.18 + 7)}, ${Math.round(c2[2] * 0.18 + 13)})`);
      ctx.globalCompositeOperation = "source-over";
      ctx.fillStyle = base;
      ctx.fillRect(0, 0, w, h);

      // 四团流体极光叠加
      ctx.globalCompositeOperation = "screen";
      for (let i = 0; i < blobs.length; i++) {
        const b = blobs[i];
        b.target = targets[i];
        const lerpRate = reducedMotion ? 1 : 0.035;
        b.color[0] += (b.target[0] - b.color[0]) * lerpRate;
        b.color[1] += (b.target[1] - b.color[1]) * lerpRate;
        b.color[2] += (b.target[2] - b.color[2]) * lerpRate;

        const driftX = Math.sin(now * b.speedX + b.phase) * 0.11;
        const driftY = Math.cos(now * b.speedY + b.phase * 1.3) * 0.10;
        const cx = (b.baseX + driftX) * w;
        const cy = (b.baseY + driftY) * h;
        const breath = 1 + smoothBass * (i % 2 === 0 ? 0.14 : 0.09) + Math.sin(t * 0.55 + b.phase) * 0.05;
        const rad = Math.max(w * b.rx, h * b.ry) * breath;

        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
        const r = Math.round(b.color[0]);
        const gr = Math.round(b.color[1]);
        const bl = Math.round(b.color[2]);
        const peak = 0.52 + smoothBass * 0.18;
        g.addColorStop(0, `rgba(${r}, ${gr}, ${bl}, ${peak.toFixed(3)})`);
        g.addColorStop(0.45, `rgba(${r}, ${gr}, ${bl}, ${(peak * 0.42).toFixed(3)})`);
        g.addColorStop(1, `rgba(${r}, ${gr}, ${bl}, 0)`);
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
      }

      // 柔光浮光粒子（MineRadio 氛围点缀）
      ctx.globalCompositeOperation = "lighter";
      for (const p of particles) {
        if (!reducedMotion) {
          const speedScale = isPlaying ? 1.0 + smoothBass * 0.8 : 0.35;
          p.x += p.vx * speedScale;
          p.y += p.vy * speedScale;
          p.twinklePhase += p.twinkleSpeed;
          if (p.y < -0.04) {
            p.y = 1.04;
            p.x = (p.x + 0.37) % 1;
          }
          if (p.x < -0.04) p.x = 1.04;
          else if (p.x > 1.04) p.x = -0.04;
        }
        const px = p.x * w;
        const py = p.y * h;
        const twinkle = 0.55 + 0.45 * Math.sin(p.twinklePhase);
        const a = p.alpha * twinkle * (0.7 + smoothBass * 0.55);
        const pr = p.radius * (1 + smoothBass * 0.3);
        const pg = ctx.createRadialGradient(px, py, 0, px, py, pr * 2.2);
        pg.addColorStop(0, `rgba(255, 255, 255, ${Math.min(0.65, a).toFixed(3)})`);
        pg.addColorStop(1, "rgba(255, 255, 255, 0)");
        ctx.fillStyle = pg;
        ctx.beginPath();
        ctx.arc(px, py, pr * 2.2, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.globalCompositeOperation = "source-over";
      if (!reducedMotion) {
        t += isPlaying ? 0.016 : 0.005;
        raf = requestAnimationFrame(drawFrame);
      }
    };

    const startTime = performance.now();
    drawFrame(startTime);

    return () => {
      cancelAnimationFrame(raf);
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
