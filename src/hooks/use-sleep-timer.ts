"use client";

import { useEffect, useRef, useState } from "react";
import { audioPlayer } from "@/lib/audio-player";
import { usePlayerStore } from "@/lib/store";

export function useSleepTimer() {
  const atEnd = usePlayerStore((s) => s.sleepAtEndOfTrack);
  const [timer, setTimer] = useState<{ minutes: number; deadline: number } | null>(null);
  const [remaining, setRemaining] = useState(0);
  const active = useRef(false);

  useEffect(() => {
    if (!timer) return;
    let timeout: ReturnType<typeof setTimeout>;
    active.current = true;
    const tick = () => {
      clearTimeout(timeout);
      if (!active.current) return;
      const left = Math.max(0, timer.deadline - Date.now());
      setRemaining(left);
      if (!left) {
        active.current = false;
        usePlayerStore.getState().setPlaying(false);
        audioPlayer.pause();
        audioPlayer.setSleepGain(1);
        setTimer(null);
        return;
      }
      if (left <= 30000) audioPlayer.setSleepGain(left / 30000);
      timeout = setTimeout(tick, Math.min(left, left > 30000 ? 1000 : 250));
    };
    timeout = setTimeout(tick, 0);
    document.addEventListener("visibilitychange", tick);
    return () => {
      active.current = false;
      clearTimeout(timeout);
      document.removeEventListener("visibilitychange", tick);
      audioPlayer.setSleepGain(1);
    };
  }, [timer]);

  function choose(minutes: number) {
    active.current = false;
    usePlayerStore.getState().setSleepAtEndOfTrack(minutes === -1);
    const ms = Math.max(minutes, 0) * 60000;
    setRemaining(ms);
    setTimer(ms ? { minutes, deadline: Date.now() + ms } : null);
  }

  return { minutes: atEnd ? -1 : timer?.minutes ?? 0, remaining, choose };
}
