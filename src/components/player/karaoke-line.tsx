import { memo, useEffect, useMemo, useRef } from "react";
import { Play } from "lucide-react";
import { usePlayerStore } from "@/lib/store";
import { audioPlayer } from "@/lib/audio-player";
import { effectiveLyricTime, lyricSeekTarget } from "@/lib/lyric-time";
import type { LyricLine } from "@/lib/types";

type SyllableItem = NonNullable<LyricLine["syllables"]>[number];

// 识别若未被解析层剥离的词曲/制作信息行，以弱化小字展示
const CREDIT_RE =
  /^(?:作词|作詞|作曲|填词|填詞|编曲|編曲|制作人?|製作人?|混音|母带|母帶|和声|和聲|和音|配唱|人声|人聲|吉他|贝斯|貝斯|鼓|键盘|鍵盤|钢琴|鋼琴|弦乐|弦樂|管弦|指挥|指揮|萨克斯|小提琴|大提琴|录音|錄音|音编|修音|监制|監製|统筹|統籌|策划|出品人?|联合出品|宣发|发行|發行|封面|文案|企划|企劃|经纪公司|經紀公司|艺人经纪|音乐总监|版权|版權|OP|SP|词|曲|唱|演唱|原唱|翻唱|原曲|改编|改編|录音室|混音师|母带工程师)\s*[:：/]/i;

const TOKEN_RE =
  /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]|[^\s\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]+\s*|\s+/g;

export function isCreditLine(text: string): boolean {
  return CREDIT_RE.test(text.trim());
}

/**
 * 为普通逐行 LRC 生成按字/按词切分的波浪律动时间片：
 * - 中文/日韩逐字切分、英文按完整单词切分，折行时自然续流不双行错位；
 * - 结合字数估算自然演唱时长并钳制在下一行之前，避免长间奏前拖拍过慢。
 */
function buildEstimatedSyllables(line: LyricLine, end?: number): SyllableItem[] {
  const rawTokens = line.text.match(TOKEN_RE);
  if (!rawTokens || rawTokens.length === 0) return [];

  const weights = rawTokens.map((tk) => {
    const trimmed = tk.trim();
    if (!trimmed) return 0.18;
    if (/^[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]$/.test(trimmed)) return 1.0;
    if (/^[.,!?;:'"()\-~，。！？；：、（）—…]+$/.test(trimmed)) return 0.25;
    return Math.max(1.0, Math.min(2.6, trimmed.length * 0.34));
  });
  const totalWeight = Math.max(1, weights.reduce((a, b) => a + b, 0));

  const naturalDur = Math.max(1.2, totalWeight * 0.34 + 0.45);
  let singDur = naturalDur;
  if (typeof end === "number" && end > line.time) {
    const span = Math.max(0.45, end - line.time);
    if (span > naturalDur * 1.55) {
      // 句后有较长停顿/间奏时，按自然语速播完即可，不拉长成慢动作
      singDur = Math.min(span - 0.25, naturalDur * 1.15);
    } else {
      singDur = Math.max(0.42, span * 0.92);
    }
  }

  let cursor = line.time;
  return rawTokens.map((text, idx) => {
    const dur = Math.max(0.06, (weights[idx] / totalWeight) * singDur);
    const sy: SyllableItem = { time: cursor, duration: dur, text };
    cursor += dur;
    return sy;
  });
}

function fmtStamp(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

/**
 * 60fps 逐字/波浪律动高亮渲染器：
 * - 含毫秒级逐字时间戳（网易云 YRC / 酷狗 KRC / 增强 LRC）：按真实音节精确驱动色彩流光与波浪上浮；
 * - 普通逐行 LRC（无 `syllables`）：按字/词自动切分并估算自然语速，同样呈现丝滑的色彩高亮与波浪律动。
 */
export function KaraokeLine({ line, end }: { line: LyricLine; end?: number }) {
  const sylWrapRef = useRef<HTMLSpanElement>(null);
  const syllables = useMemo(
    () =>
      line.syllables && line.syllables.length > 0
        ? line.syllables
        : buildEstimatedSyllables(line, end),
    [line, end]
  );

  useEffect(() => {
    if (syllables.length === 0) return;
    const nodes = sylWrapRef.current?.children;
    if (!nodes?.length) return;

    const reduced =
      typeof window !== "undefined" &&
      (window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
        document.documentElement.classList.contains("performance"));

    if (reduced) {
      for (let i = 0; i < nodes.length; i++) {
        const el = nodes[i] as HTMLElement;
        el.style.setProperty("--p", "100%");
        el.style.setProperty("--feather", "0%");
        el.style.setProperty("--lift", "0px");
        el.style.setProperty("--scale", "1");
        el.dataset.singing = "false";
        el.dataset.sung = "true";
      }
      return;
    }

    let frame = 0;
    const draw = () => {
      const st = usePlayerStore.getState();
      const rawAudioTime =
        st.isPlaying && audioPlayer.isPlaying()
          ? audioPlayer.getCurrentTime()
          : st.currentTime;
      const time = effectiveLyricTime(rawAudioTime, st.speed, st.lyricOffset);

      for (let i = 0; i < syllables.length && i < nodes.length; i++) {
        const sy = syllables[i];
        const nextTime = syllables[i + 1]?.time ?? line.endTime ?? end ?? sy.time + 0.42;
        const dur = Math.max(0.06, sy.duration ?? Math.min(1.5, nextTime - sy.time));
        const progress = Math.max(0, Math.min(1, (time - sy.time) / dur));
        const el = nodes[i] as HTMLElement;
        el.style.setProperty("--p", `${(progress * 100).toFixed(1)}%`);
        el.style.setProperty("--feather", progress > 0 && progress < 1 ? "22%" : "0%");
        // AMLL 弹性波浪律动：唱到当前字时轻柔涌起 -3.5px 波峰并微放大 1.032，唱完落回 -0.5px 保持呼吸层次
        const wave = progress > 0 && progress < 1 ? Math.sin(progress * Math.PI * 0.85) : 0;
        const lift = progress <= 0 ? 0 : progress < 1 ? -3.5 * wave : -0.5;
        const scale = progress > 0 && progress < 1 ? 1 + 0.032 * wave : 1;
        el.style.setProperty("--lift", `${lift.toFixed(2)}px`);
        el.style.setProperty("--scale", scale.toFixed(4));
        el.dataset.singing = progress > 0.02 && progress < 0.98 ? "true" : "false";
        el.dataset.sung = progress >= 0.98 ? "true" : "false";
      }
      if (st.isPlaying && !(typeof document !== "undefined" && document.hidden)) {
        frame = requestAnimationFrame(draw);
      } else {
        frame = 0;
      }
    };

    const onVisibility = () => {
      if (typeof document === "undefined") return;
      if (document.hidden) {
        cancelAnimationFrame(frame);
        frame = 0;
      } else {
        cancelAnimationFrame(frame);
        draw();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    draw();
    const unsub = usePlayerStore.subscribe((s, p) => {
      if (
        s.isPlaying !== p.isPlaying ||
        s.lyricOffset !== p.lyricOffset ||
        (!s.isPlaying && s.currentTime !== p.currentTime)
      ) {
        cancelAnimationFrame(frame);
        draw();
      }
    });
    return () => {
      unsub();
      document.removeEventListener("visibilitychange", onVisibility);
      cancelAnimationFrame(frame);
    };
  }, [line, end, syllables]);

  if (syllables.length > 0) {
    return (
      <span key={`${line.time}-${line.text}`} ref={sylWrapRef} className="fs-karaoke-syl">
        {syllables.map((sy, i) => (
          <span
            key={i}
            className="fs-syl"
            data-long={sy.duration && sy.duration >= 0.6 ? "true" : undefined}
          >
            {sy.text}
          </span>
        ))}
      </span>
    );
  }

  return <span className="fs-lyric-plain-active">{line.text}</span>;
}

/** 稳定不跳动的折叠式间奏 / 前奏呼吸三点指示器 */
export function InterludeDots({
  start,
  end,
  visible,
  centered,
}: {
  start: number;
  end: number;
  visible: boolean;
  centered?: boolean;
}) {
  const dotsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!visible) return;
    let frame = 0;
    const dur = Math.max(0.5, end - start);
    const draw = (now = performance.now()) => {
      const st = usePlayerStore.getState();
      const nodes = dotsRef.current?.children;
      if (nodes && nodes.length === 3) {
        const rawTime =
          st.isPlaying && audioPlayer.isPlaying()
            ? audioPlayer.getCurrentTime()
            : st.currentTime;
        const time = effectiveLyricTime(rawTime, st.speed, st.lyricOffset);
        const p = Math.max(0, Math.min(1, (time - start) / dur));
        const remaining = end - time;
        const entryScale = remaining < 0.45 ? Math.max(0.2, remaining / 0.45) : 1;
        for (let i = 0; i < 3; i++) {
          const el = nodes[i] as HTMLElement;
          const dotP = Math.max(0, Math.min(1, (p - i / 3) * 3));
          const breath = 1 + 0.14 * Math.sin(now * 0.0045 - i * 0.9);
          const scale = (0.82 + dotP * 0.24) * breath * entryScale;
          el.dataset.lit = dotP > 0.05 ? "true" : "false";
          el.style.opacity = (0.22 + dotP * 0.76).toFixed(3);
          el.style.transform = `scale(${scale.toFixed(3)})`;
        }
      }
      if (st.isPlaying && !(typeof document !== "undefined" && document.hidden)) {
        frame = requestAnimationFrame(draw);
      } else {
        frame = 0;
      }
    };
    const onVisibility = () => {
      if (typeof document === "undefined") return;
      if (document.hidden) {
        cancelAnimationFrame(frame);
        frame = 0;
      } else {
        cancelAnimationFrame(frame);
        draw();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    draw();
    const unsub = usePlayerStore.subscribe((s, p) => {
      if (s.isPlaying !== p.isPlaying || s.lyricOffset !== p.lyricOffset) {
        cancelAnimationFrame(frame);
        draw();
      }
    });
    return () => {
      unsub();
      document.removeEventListener("visibilitychange", onVisibility);
      cancelAnimationFrame(frame);
    };
  }, [start, end, visible]);

  return (
    <div
      aria-hidden={!visible}
      className={`grid transition-[grid-template-rows,opacity] duration-400 ease-[var(--ease-smooth)] ${
        visible ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0 pointer-events-none"
      }`}
    >
      <div className="overflow-hidden">
        <div
          ref={dotsRef}
          aria-label={visible ? "间奏中" : undefined}
          className={`flex items-center gap-2.5 px-3 py-3.5 ${centered ? "justify-center" : "justify-start"}`}
        >
          <span className="fs-interlude-dot" />
          <span className="fs-interlude-dot" />
          <span className="fs-interlude-dot" />
        </div>
      </div>
    </div>
  );
}

export const LyricRow = memo(function LyricRow({
  line,
  end,
  active,
  distance,
  past,
  credit,
  showTrans,
}: {
  line: LyricLine;
  end?: number;
  active: boolean;
  distance: number;
  past: boolean;
  credit: boolean;
  showTrans: boolean;
}) {
  const depth = active ? 0 : Math.min(4, distance);
  return (
    <button
      type="button"
      className="fs-lyric-line group/lyric"
      aria-current={active ? "true" : undefined}
      data-past={past ? "true" : undefined}
      data-credit={credit ? "true" : undefined}
      data-depth={depth}
      onClick={() => {
        const offset = usePlayerStore.getState().lyricOffset;
        audioPlayer.seek(lyricSeekTarget(line.time, offset));
      }}
    >
      <span className="block pr-12">
        {active ? <KaraokeLine line={line} end={end} /> : line.text}
        {showTrans && line.transText && <span className="fs-lyric-trans">{line.transText}</span>}
      </span>
      {!credit && (
        <span
          aria-hidden="true"
          className="fs-lyric-seek-pill pointer-events-none absolute right-1 top-1/2 -translate-y-1/2 inline-flex items-center gap-1 text-[11px] font-medium tabular-nums text-white/46 opacity-0 group-hover/lyric:opacity-100 transition-opacity duration-150"
        >
          <Play className="size-2.5 fill-current opacity-80" />
          {fmtStamp(line.time)}
        </span>
      )}
    </button>
  );
});
