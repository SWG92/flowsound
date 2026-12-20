import { useEffect, useState } from "react";
import { Lock, Pause, Play, SkipBack, SkipForward, X, GripHorizontal } from "lucide-react";
import {
  sendDesktopLyricsCommand,
  setDesktopLyricsLock,
  windowStartDragging,
  type DesktopLyricsPayload,
} from "@/lib/backend";

const INITIAL: DesktopLyricsPayload = {
  songName: "FlowSound",
  artist: "",
  playing: false,
  line: "FlowSound · 流动之声",
  trans: "",
  nextLine: "",
};

/**
 * 独立透明置顶桌面悬浮歌词窗（Tauri v2 WebviewWindow `desktop-lyrics`）。
 * 平时无框透明不遮挡桌面，悬停显露极简拖动与播控条，支持一键鼠标穿透锁定（可在主栏或系统托盘解锁）。
 */
export function DesktopLyricsWindow() {
  const [data, setData] = useState<DesktopLyricsPayload>(INITIAL);
  const [locked, setLocked] = useState(false);

  useEffect(() => {
    document.documentElement.classList.add("fs-lyrics-win");
    let unsubUpdate: (() => void) | undefined;
    let unsubLock: (() => void) | undefined;

    void import("@tauri-apps/api/event").then(async ({ listen }) => {
      unsubUpdate = await listen<DesktopLyricsPayload>("desktop-lyrics-update", (ev) => {
        setData(ev.payload);
      });
      unsubLock = await listen<boolean>("desktop-lyrics-lock", (ev) => {
        setLocked(ev.payload);
      });
      sendDesktopLyricsCommand("sync-lyrics");
    });

    return () => {
      unsubUpdate?.();
      unsubLock?.();
    };
  }, []);

  const primary = data.line || (data.songName ? `${data.songName}${data.artist ? ` - ${data.artist}` : ""}` : "FlowSound");
  const secondary = data.trans || data.nextLine;

  return (
    <div
      onMouseDown={(e) => {
        if (locked || (e.target as HTMLElement).closest("button")) return;
        if (e.buttons === 1) void windowStartDragging();
      }}
      className={`group w-screen h-screen flex flex-col items-center justify-center px-5 py-2 select-none rounded-2xl transition-colors duration-200 ${
        locked ? "" : "hover:bg-[#0d0e16]/72 hover:backdrop-blur-xl hover:ring-1 hover:ring-white/12 cursor-grab active:cursor-grabbing"
      }`}
    >
      {/* 悬停极简播控条 */}
      {!locked && (
        <div className="flex items-center gap-1.5 mb-1 opacity-0 group-hover:opacity-100 transition-opacity duration-200">
          <span className="inline-flex items-center gap-1 text-[10px] text-white/55 pr-1">
            <GripHorizontal className="size-3" />拖动
          </span>
          <button
            type="button"
            title="上一首"
            onClick={() => sendDesktopLyricsCommand("prev")}
            className="size-6 rounded-full grid place-items-center text-white/80 hover:text-white hover:bg-white/15 cursor-pointer"
          >
            <SkipBack className="size-3 fill-current" />
          </button>
          <button
            type="button"
            title={data.playing ? "暂停" : "播放"}
            onClick={() => sendDesktopLyricsCommand("playpause")}
            className="size-6 rounded-full grid place-items-center bg-white/90 text-[#101018] hover:bg-white cursor-pointer"
          >
            {data.playing ? <Pause className="size-3 fill-current" /> : <Play className="size-3 fill-current ml-0.5" />}
          </button>
          <button
            type="button"
            title="下一首"
            onClick={() => sendDesktopLyricsCommand("next")}
            className="size-6 rounded-full grid place-items-center text-white/80 hover:text-white hover:bg-white/15 cursor-pointer"
          >
            <SkipForward className="size-3 fill-current" />
          </button>
          <button
            type="button"
            title="锁定穿透（可在系统托盘解锁）"
            onClick={() => void setDesktopLyricsLock(true)}
            className="size-6 rounded-full grid place-items-center text-white/75 hover:text-white hover:bg-white/15 cursor-pointer ml-1"
          >
            <Lock className="size-3" />
          </button>
          <button
            type="button"
            title="隐藏桌面歌词"
            onClick={() => sendDesktopLyricsCommand("close")}
            className="size-6 rounded-full grid place-items-center text-white/75 hover:text-rose-300 hover:bg-white/15 cursor-pointer"
          >
            <X className="size-3.5" />
          </button>
        </div>
      )}

      {/* 主行歌词（高对比流光渐变 + 柔影，亮暗桌面皆清晰） */}
      <p
        className="w-full text-center text-[25px] font-bold tracking-wide leading-tight truncate px-2 text-white"
        style={{
          textShadow: "0 2px 10px rgba(0,0,0,0.88), 0 0 2px rgba(0,0,0,0.95), 0 0 22px rgba(139,92,246,0.45)",
        }}
      >
        {primary}
      </p>

      {/* 译文或下一句预览 */}
      {secondary && (
        <p
          className="w-full text-center text-[13.5px] font-medium text-white/78 truncate mt-1 px-4"
          style={{
            textShadow: "0 1px 8px rgba(0,0,0,0.9), 0 0 2px rgba(0,0,0,0.95)",
          }}
        >
          {secondary}
        </p>
      )}
    </div>
  );
}
