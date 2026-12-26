import { useEffect, useRef } from "react";
import { LocateFixed, Music2 } from "lucide-react";
import { usePlayerStore } from "@/lib/store";
import { effectiveLyricTime } from "@/lib/lyric-time";
import type { LyricLine } from "@/lib/types";
import { InterludeDots, isCreditLine, LyricRow } from "./karaoke-line";

interface LyricsStageProps {
  open: boolean;
  lyrics: LyricLine[];
  lyricsLoading: boolean;
  lyricIdx: number;
  lyricTrans: boolean;
  inZen: boolean;
  uiIdle: boolean;
  hiddenOnMobile: boolean;
  browsing: boolean;
  setBrowsing: (v: boolean) => void;
}

export function LyricsStage({
  open,
  lyrics,
  lyricsLoading,
  lyricIdx,
  lyricTrans,
  inZen,
  uiIdle,
  hiddenOnMobile,
  browsing,
  setBrowsing,
}: LyricsStageProps) {
  const currentTime = usePlayerStore((s) => s.currentTime);
  const speed = usePlayerStore((s) => s.speed);
  const lyricOffset = usePlayerStore((s) => s.lyricOffset);

  const viewportRef = useRef<HTMLDivElement>(null);
  const browseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const springRaf = useRef<number>(0);
  const springVel = useRef<number>(0);

  // 弹簧物理平滑滚动：将当前演唱行稳稳托在 35% 黄金视觉焦点，带柔和惯性阻尼
  useEffect(() => {
    const box = viewportRef.current;
    if (!open || !box || browsing || !lyrics.length) {
      if (springRaf.current) {
        cancelAnimationFrame(springRaf.current);
        springRaf.current = 0;
      }
      return;
    }
    const target =
      box.querySelector<HTMLElement>('[aria-current="true"]') ??
      box.querySelector<HTMLElement>(".fs-lyric-line");
    if (!target) return;

    const maxScroll = Math.max(0, box.scrollHeight - box.clientHeight);
    const desiredTop = Math.max(
      0,
      Math.min(maxScroll, target.offsetTop - box.clientHeight * 0.36)
    );

    const reduced =
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
      document.documentElement.classList.contains("performance");
    if (reduced || lyricIdx < 0) {
      box.scrollTop = desiredTop;
      springVel.current = 0;
      return;
    }

    if (springRaf.current) cancelAnimationFrame(springRaf.current);
    let lastTs = performance.now();
    const stiffness = 128;
    const damping = 22;

    const step = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      const cur = box.scrollTop;
      const disp = cur - desiredTop;
      const acc = -stiffness * disp - damping * springVel.current;
      springVel.current += acc * dt;
      const next = cur + springVel.current * dt;
      box.scrollTop = next;
      if (Math.abs(next - desiredTop) < 0.4 && Math.abs(springVel.current) < 0.4) {
        box.scrollTop = desiredTop;
        springVel.current = 0;
        springRaf.current = 0;
        return;
      }
      springRaf.current = requestAnimationFrame(step);
    };
    springRaf.current = requestAnimationFrame(step);

    return () => {
      if (springRaf.current) {
        cancelAnimationFrame(springRaf.current);
        springRaf.current = 0;
      }
    };
  }, [open, lyricIdx, lyrics, lyricTrans, browsing, inZen]);

  useEffect(
    () => () => {
      if (browseTimer.current) clearTimeout(browseTimer.current);
      if (springRaf.current) cancelAnimationFrame(springRaf.current);
    },
    []
  );

  const markBrowsing = () => {
    if (springRaf.current) {
      cancelAnimationFrame(springRaf.current);
      springRaf.current = 0;
      springVel.current = 0;
    }
    setBrowsing(true);
    if (browseTimer.current) clearTimeout(browseTimer.current);
    browseTimer.current = setTimeout(() => setBrowsing(false), 4800);
  };

  if (lyrics.length === 0) {
    if (lyricsLoading) {
      return (
        <div
          className={`min-h-0 min-w-0 flex flex-col justify-center gap-5 px-8 ${
            hiddenOnMobile ? "hidden lg:flex" : "flex"
          }`}
        >
          <p className="sr-only">正在加载歌词</p>
          <div className="h-7 w-3/5 rounded-xl bg-white/8 animate-pulse" />
          <div className="h-9 w-4/5 rounded-xl bg-white/14 animate-pulse" />
          <div className="h-7 w-2/3 rounded-xl bg-white/8 animate-pulse" />
          <div className="h-7 w-1/2 rounded-xl bg-white/6 animate-pulse" />
        </div>
      );
    }
    return (
      <div
        className={`min-h-0 min-w-0 flex flex-col items-center lg:items-start justify-center gap-2 px-8 text-white/40 ${
          hiddenOnMobile ? "hidden lg:flex" : "flex"
        }`}
      >
        <Music2 className="size-8 opacity-35" />
        <p className="text-lg font-medium text-white/60 tracking-wide">纯音乐或暂无同步歌词</p>
      </div>
    );
  }

  const effTime = effectiveLyricTime(currentTime, speed, lyricOffset);
  // 较长前奏（>= 5.5s）或纯乐器间奏（>= 8.0s）浮现连续充能呼吸三点
  const hasLongIntro = lyrics[0].time >= 5.5;
  const introActive = hasLongIntro && lyricIdx < 0 && effTime < lyrics[0].time - 0.12;

  return (
    <div
      className={`relative min-h-0 min-w-0 overflow-hidden ${
        inZen
          ? "h-[85vh] max-h-[840px] fs-zen-lyrics"
          : `h-[80vh] max-h-[760px] ${hiddenOnMobile ? "hidden lg:block" : "block"}`
      }`}
    >
      <div
        ref={viewportRef}
        role="region"
        aria-label="同步歌词"
        data-idle={uiIdle && !browsing ? "true" : undefined}
        data-browsing={browsing ? "true" : undefined}
        onWheel={markBrowsing}
        onTouchMove={markBrowsing}
        className="fs-lyric-scroll no-scrollbar pl-4 pr-3"
      >
        <div className="h-[32%]" />
        {hasLongIntro && (
          <InterludeDots start={0} end={lyrics[0].time} visible={introActive} centered={inZen} />
        )}
        {lyrics.map((line, i) => {
          const nextLine = lyrics[i + 1];
          const hasExactEnd = typeof line.endTime === "number" && line.endTime > line.time;
          const lineEnd = hasExactEnd ? line.endTime! : line.time + 4.5;
          const minGap = hasExactEnd ? 8.0 : 9.0;
          const hasInterludeSlot = !!nextLine && nextLine.time - lineEnd >= minGap;
          const showInterlude =
            hasInterludeSlot &&
            lyricIdx === i &&
            effTime >= lineEnd &&
            effTime < nextLine.time - 0.12;

          return (
            <div key={`${line.time}-${i}`}>
              <LyricRow
                line={line}
                end={nextLine?.time}
                active={lyricIdx === i}
                distance={lyricIdx >= 0 ? Math.abs(i - lyricIdx) : i}
                past={lyricIdx > i}
                credit={isCreditLine(line.text)}
                showTrans={lyricTrans}
              />
              {hasInterludeSlot && (
                <InterludeDots
                  start={lineEnd}
                  end={nextLine.time}
                  visible={showInterlude}
                  centered={inZen}
                />
              )}
            </div>
          );
        })}
        <div className="h-[48%]" />
      </div>

      {browsing && (
        <button
          type="button"
          onClick={() => setBrowsing(false)}
          className="absolute bottom-4 left-1/2 -translate-x-1/2 flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/12 hover:bg-white/20 border border-white/14 backdrop-blur-2xl shadow-[0_12px_32px_rgba(0,0,0,0.45)] text-xs font-medium text-white/90 cursor-pointer transition-all"
        >
          <LocateFixed className="size-3.5" />
          回到当前行
        </button>
      )}
    </div>
  );
}
