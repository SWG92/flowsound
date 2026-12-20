import { useEffect, useRef } from "react";
import { audioPlayer } from "@/lib/audio-player";

interface FluidWaveProps {
  playing: boolean;
  className?: string;
  height?: number;
  auraRef?: React.RefObject<HTMLDivElement | null>;
}

/**
 * FlowSound 标志性三层流光声波可视化：
 * 桌面端接入本机流代理实时 FFT 频谱驱动低/中/高频能量；无分析器或静音时平滑过渡到有机微幅律动。
 * 遵循性能模式与系统减少动态偏好设置。
 */
export function FluidWave({ playing, className = "", height = 34, auraRef }: FluidWaveProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reducedMotion =
      typeof window !== "undefined" &&
      (window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
        document.documentElement.classList.contains("performance"));

    let raf = 0;
    let phase = 0;
    let smoothAmp = playing ? 0.35 : 0.05;
    let smoothBass = 0.25;
    let smoothMid = 0.2;
    let smoothHigh = 0.15;
    let freqBuf: Uint8Array<ArrayBuffer> | null = null;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(120, Math.round(rect.width * dpr));
      const h = Math.max(24, Math.round(height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
    };
    resize();
    window.addEventListener("resize", resize);

    const drawRibbon = (
      w: number,
      h: number,
      amp: number,
      freq: number,
      speedOffset: number,
      colors: [string, string, string],
      lineWidth: number,
      alpha: number
    ) => {
      const midY = h * 0.54;
      const grad = ctx.createLinearGradient(0, 0, w, 0);
      grad.addColorStop(0, "rgba(255,255,255,0)");
      grad.addColorStop(0.16, colors[0]);
      grad.addColorStop(0.52, colors[1]);
      grad.addColorStop(0.84, colors[2]);
      grad.addColorStop(1, "rgba(255,255,255,0)");

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = grad;
      ctx.lineWidth = lineWidth;
      ctx.lineCap = "round";
      ctx.beginPath();

      const steps = 48;
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const x = t * w;
        // 边缘平滑收束，中间呼吸鼓起
        const env = Math.sin(t * Math.PI);
        const envelope = env * env;
        const y =
          midY +
          Math.sin(t * Math.PI * freq + phase * speedOffset) * amp * envelope +
          Math.sin(t * Math.PI * (freq * 1.8) - phase * speedOffset * 0.7) * (amp * 0.35) * envelope;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();
    };

    const render = () => {
      const w = canvas.width;
      const h = canvas.height;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      ctx.clearRect(0, 0, w, h);

      let targetBass = playing ? 0.56 : 0.06;
      let targetMid = playing ? 0.44 : 0.04;
      let targetHigh = playing ? 0.34 : 0.03;

      if (playing && !reducedMotion) {
        const analyser = audioPlayer.ensureVisualizerAnalyser();
        if (analyser) {
          if (!freqBuf || freqBuf.length !== analyser.frequencyBinCount) {
            freqBuf = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
          }
          analyser.getByteFrequencyData(freqBuf);
          const n = freqBuf.length;
          let b = 0;
          let m = 0;
          let hi = 0;
          const bEnd = Math.max(1, Math.floor(n * 0.22));
          const mEnd = Math.max(bEnd + 1, Math.floor(n * 0.6));
          for (let i = 0; i < bEnd; i++) b += freqBuf[i];
          for (let i = bEnd; i < mEnd; i++) m += freqBuf[i];
          for (let i = mEnd; i < n; i++) hi += freqBuf[i];
          const bNorm = b / (bEnd * 255);
          const mNorm = m / ((mEnd - bEnd) * 255);
          const hNorm = hi / (Math.max(1, n - mEnd) * 255);
          if (bNorm + mNorm + hNorm > 0.02) {
            targetBass = Math.min(1, bNorm * 1.25 + 0.14);
            targetMid = Math.min(1, mNorm * 1.3 + 0.12);
            targetHigh = Math.min(1, hNorm * 1.4 + 0.1);
          }
        }
      }

      smoothBass += (targetBass - smoothBass) * 0.14;
      smoothMid += (targetMid - smoothMid) * 0.14;
      smoothHigh += (targetHigh - smoothHigh) * 0.14;
      smoothAmp += ((playing ? 1 : 0.18) - smoothAmp) * 0.08;

      const maxH = h * 0.44 * smoothAmp;
      drawRibbon(w, h, maxH * smoothBass, 2.2, 1.0, ["#ff6b8b", "#a78bfa", "#38bdf8"], 2.1 * dpr, 0.85);
      drawRibbon(w, h, maxH * smoothMid * 0.85, 3.1, -1.25, ["#f472b6", "#818cf8", "#67e8f9"], 1.5 * dpr, 0.58);
      drawRibbon(w, h, maxH * smoothHigh * 0.72, 4.3, 1.55, ["#fda4af", "#c4b5fd", "#bae6fd"], 1.1 * dpr, 0.4);

      // 零重渲染直接驱动封面背后的低频呼吸光环
      const aura = auraRef?.current;
      if (aura) {
        const pulse = playing && !reducedMotion ? 1 + smoothBass * 0.085 : 0.96;
        const glow = playing && !reducedMotion ? 0.42 + smoothBass * 0.34 : 0.25;
        aura.style.transform = `translateY(14px) scale(${pulse.toFixed(3)})`;
        aura.style.opacity = glow.toFixed(3);
      }

      if (!reducedMotion) {
        phase += playing ? 0.042 + smoothBass * 0.025 : 0.012;
        raf = requestAnimationFrame(render);
      }
    };

    render();
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
    };
  }, [playing, height, auraRef]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      style={{ height }}
      className={`w-full block pointer-events-none ${className}`}
    />
  );
}
