"use client";

import { useEffect, useState } from "react";
import { audioPlayer } from "@/lib/audio-player";

/**
 * 监听原生音频播放状态，驱动可视化条的激活/休眠切换（事件驱动，无需定时器轮询）。
 */
export function useVisualizer() {
  const [isPlaying, setIsPlaying] = useState(() => audioPlayer.isPlaying());

  useEffect(() => {
    const unsubStart = audioPlayer.onSongStart(() => setIsPlaying(true));
    const unsubState = audioPlayer.onPlayStateChange((playing) => setIsPlaying(playing));
    return () => {
      unsubStart();
      unsubState();
    };
  }, []);

  return {
    frequencies: [],
    isActive: isPlaying,
  };
}
