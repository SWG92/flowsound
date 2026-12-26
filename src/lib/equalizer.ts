"use client";

import type { EQBand } from "./eq-store";

// 原生 HTMLAudioElement Web Audio 均衡器引擎。
// 每次切歌创建独立音频元素（不再复用元素池），只需按元素缓存一次 MediaElementSourceNode：
// 1. createMediaElementSource 对同一元素只能调用一次；
// 2. 元素被捕获后输出走 Web Audio 图，关闭 EQ 时将 source 直连 analyser -> destination 旁路；
// 3. 跨域音频需带 crossOrigin="anonymous" 加载，否则 Web Audio 输出静音。

interface EQGraph {
  element: HTMLAudioElement;
  source: MediaElementAudioSourceNode;
  filters: BiquadFilterNode[];
  compressor: DynamicsCompressorNode;
  makeupGain: GainNode;
  analyser: AnalyserNode;
}

let audioContext: AudioContext | null = null;
const graphs = new WeakMap<HTMLAudioElement, EQGraph>();
let activeGraph: EQGraph | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!audioContext || audioContext.state === "closed") {
    try {
      const Ctor = window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      audioContext = new Ctor();
    } catch {
      return null;
    }
  }
  if (audioContext.state === "suspended") {
    void audioContext.resume().catch(() => {});
  }
  return audioContext;
}

export function getAnalyser(): AnalyserNode | null {
  return activeGraph?.analyser ?? null;
}

function routeGraph(graph: EQGraph, eqEnabled: boolean, loudnessNorm: boolean) {
  if (!audioContext) return;
  try {
    graph.source.disconnect();
    for (const f of graph.filters) f.disconnect();
    graph.compressor.disconnect();
    graph.makeupGain.disconnect();
    graph.analyser.disconnect();

    let prev: AudioNode = graph.source;
    if (eqEnabled) {
      for (const filter of graph.filters) {
        prev.connect(filter);
        prev = filter;
      }
    }
    if (loudnessNorm) {
      prev.connect(graph.compressor);
      graph.compressor.connect(graph.makeupGain);
      prev = graph.makeupGain;
    }
    prev.connect(graph.analyser);
    graph.analyser.connect(audioContext.destination);
  } catch { /* ignore */ }
}

function createGraph(element: HTMLAudioElement, bands: EQBand[]): EQGraph | null {
  const ctx = getAudioContext();
  if (!ctx) return null;
  try {
    const source = ctx.createMediaElementSource(element);
    const filters = bands.map((band) => {
      const filter = ctx.createBiquadFilter();
      filter.type = "peaking";
      filter.frequency.value = band.frequency;
      filter.Q.value = 1.0;
      filter.gain.value = band.gain;
      return filter;
    });
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -18;
    compressor.knee.value = 18;
    compressor.ratio.value = 4;
    compressor.attack.value = 0.006;
    compressor.release.value = 0.22;
    const makeupGain = ctx.createGain();
    makeupGain.gain.value = 1.18;

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 64;
    analyser.smoothingTimeConstant = 0.8;

    const graph: EQGraph = { element, source, filters, compressor, makeupGain, analyser };
    graphs.set(element, graph);
    return graph;
  } catch {
    return null;
  }
}

export function setupEQForElement(
  element: HTMLAudioElement,
  bands: EQBand[],
  enabled: boolean,
  loudnessNorm = false
): boolean {
  if (element.crossOrigin !== "anonymous") return false;
  const effective = enabled ? bands : bands.map((b) => ({ ...b, gain: 0 }));
  let graph = graphs.get(element) ?? null;
  if (!graph) {
    graph = createGraph(element, effective);
  } else {
    applyBands(effective, graph);
  }
  if (!graph) return false;

  activeGraph = graph;
  routeGraph(graph, enabled, loudnessNorm);
  return true;
}

export function clearActiveEQFor(element: HTMLAudioElement | null) {
  if (element && activeGraph?.element === element) {
    activeGraph = null;
  }
}

export function updateAudioDSP(eqEnabled: boolean, loudnessNorm: boolean) {
  if (!activeGraph) return;
  routeGraph(activeGraph, eqEnabled, loudnessNorm);
}

export function setEQBypass(bypass: boolean) {
  updateAudioDSP(!bypass, false);
}

export function applyBands(bands: EQBand[], graph?: EQGraph | null) {
  const target = graph ?? activeGraph;
  if (!target) return;
  for (let i = 0; i < bands.length && i < target.filters.length; i++) {
    target.filters[i].gain.value = bands[i].gain;
  }
}

export function hasActiveGraph(): boolean {
  return activeGraph !== null;
}

export function destroyEQ() {
  activeGraph = null;
  void audioContext?.close();
  audioContext = null;
}

// 探测音频地址是否允许跨域加载（仅取 2 字节）。桌面端已由主进程注入同源 CORS 头。
const corsCache = new Map<string, boolean>();

export async function probeCors(url: string): Promise<boolean> {
  const cached = corsCache.get(url);
  if (cached !== undefined) return cached;

  let ok = false;
  try {
    const res = await fetch(url, {
      method: "GET",
      mode: "cors",
      headers: { Range: "bytes=0-1" },
      signal: AbortSignal.timeout(5000),
    });
    ok = res.ok || res.status === 206;
  } catch {
    ok = false;
  }

  if (corsCache.size > 50) corsCache.clear();
  corsCache.set(url, ok);
  return ok;
}
