import { useEffect, useState } from "react";

export interface CoverPalette {
  primary: string;
  secondary: string;
  glow: string;
}

const DEFAULT_PALETTE: CoverPalette = {
  primary: "rgb(28, 34, 52)",
  secondary: "rgb(18, 22, 34)",
  glow: "rgba(96, 130, 210, 0.38)",
};

const cache = new Map<string, CoverPalette>();

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r: h = (g - b) / d + (g < b ? 6 : 0); break;
      case g: h = (b - r) / d + 2; break;
      case b: h = (r - g) / d + 4; break;
    }
    h *= 60;
  }
  return [h, s, l];
}

function hslCss(h: number, s: number, l: number, a = 1) {
  return `hsla(${Math.round(h)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%, ${a})`;
}

/**
 * 从专辑封面提取饱满深邃的氛围双色（自动提纯饱和度并压低明度，杜绝脏灰浑浊背景）。
 */
export function useCoverPalette(coverUrl: string | null | undefined): CoverPalette {
  const [palette, setPalette] = useState<CoverPalette>(() => (coverUrl && cache.get(coverUrl)) || DEFAULT_PALETTE);

  useEffect(() => {
    if (!coverUrl) {
      setPalette(DEFAULT_PALETTE);
      return;
    }
    const cached = cache.get(coverUrl);
    if (cached) {
      setPalette(cached);
      return;
    }

    let cancelled = false;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (cancelled) return;
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 24;
        canvas.height = 24;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, 24, 24);
        const { data } = ctx.getImageData(0, 0, 24, 24);

        let bestH = 220, bestS = 0.35, bestScore = -1;
        let sumR = 0, sumG = 0, sumB = 0, count = 0;

        for (let i = 0; i < data.length; i += 4) {
          const r = data[i], g = data[i + 1], b = data[i + 2];
          const [h, s, l] = rgbToHsl(r, g, b);
          if (l < 0.08 || l > 0.92) continue;
          sumR += r; sumG += g; sumB += b; count++;
          const score = s * (1 - Math.abs(l - 0.5) * 1.4);
          if (score > bestScore) {
            bestScore = score;
            bestH = h;
            bestS = s;
          }
        }

        const [avgH, avgS] = count > 0 ? rgbToHsl(sumR / count, sumG / count, sumB / count) : [220, 0.3, 0.3];
        const richS = Math.min(0.68, Math.max(0.28, bestS * 1.15));
        const secH = (avgH + 28) % 360;
        const secS = Math.min(0.55, Math.max(0.22, avgS));

        const next: CoverPalette = {
          primary: hslCss(bestH, richS, 0.16),
          secondary: hslCss(secH, secS, 0.09),
          glow: hslCss(bestH, Math.min(0.8, richS + 0.14), 0.42, 0.34),
        };
        if (cache.size > 60) cache.clear();
        cache.set(coverUrl, next);
        setPalette(next);
      } catch {
        setPalette(DEFAULT_PALETTE);
      }
    };
    img.onerror = () => {
      if (!cancelled) setPalette(DEFAULT_PALETTE);
    };
    img.src = coverUrl;

    return () => { cancelled = true; };
  }, [coverUrl]);

  return palette;
}
