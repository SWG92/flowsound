import { useEffect, useState } from "react";
import { Lock, Pause, Play, SkipBack, SkipForward, X, GripHorizontal, Palette, Minus, Plus, Square } from "lucide-react";
import {
  getDesktopLyricsState,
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

const STYLES = [
  {
    id: "ice",
    label: "冰川白",
    className: "text-white",
    shadow: "0 2px 10px rgba(0,0,0,0.9), 0 0 2px rgba(0,0,0,0.95), 0 0 22px rgba(56,189,248,0.45)",
  },
  {
    id: "aurora",
    label: "流光紫",
    className: "bg-gradient-to-r from-[#ff7aa2] via-[#c4b5fd] to-[#67e8f9] bg-clip-text text-transparent",
    shadow: "0 2px 12px rgba(0,0,0,0.92)",
  },
  {
    id: "amber",
    label: "暖阳金",
    className: "text-[#fde68a]",
    shadow: "0 2px 10px rgba(0,0,0,0.9), 0 0 2px rgba(0,0,0,0.95), 0 0 20px rgba(245,158,11,0.45)",
  },
] as const;

const PREF_KEY = "flowsound_desktop_lyrics_pref";

function loadPref(): { size: number; themeIdx: number; frosted: boolean } {
  try {
    const raw = localStorage.getItem(PREF_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      return {
        size: Number.isFinite(p.size) ? Math.max(18, Math.min(34, p.size)) : 25,
        themeIdx: Number.isFinite(p.themeIdx) ? p.themeIdx % STYLES.length : 0,
        frosted: !!p.frosted,
      };
    }
  } catch { /* ignore */ }
  return { size: 25, themeIdx: 0, frosted: true };
}

/**
 * 独立透明置顶桌面悬浮歌词窗（Tauri v2 WebviewWindow `desktop-lyrics`）。
 * 支持三套流光配色、字号 A-/A+、半透明毛玻璃背景开关、悬停拖动播控与鼠标穿透锁定。
 */
export function DesktopLyricsWindow() {
  const [data, setData] = useState<DesktopLyricsPayload>(INITIAL);
  const [locked, setLocked] = useState(false);
  const [pref, setPref] = useState(loadPref);

  const updatePref = (patch: Partial<typeof pref>) => {
    setPref((prev) => {
      const next = { ...prev, ...patch };
      try { localStorage.setItem(PREF_KEY, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  };

  useEffect(() => {
    document.documentElement.classList.add("fs-lyrics-win");
    let active = true;
    let unsubUpdate: (() => void) | undefined;
    let unsubLock: (() => void) | undefined;

    void getDesktopLyricsState()
      .then((st) => {
        if (!active) return;
        setLocked(st.locked);
        if (st.payload) setData(st.payload);
      })
      .catch(() => {});

    void import("@tauri-apps/api/event").then(async ({ listen }) => {
      const u1 = await listen<DesktopLyricsPayload>("desktop-lyrics-update", (ev) => {
        if (active) setData(ev.payload);
      });
      const u2 = await listen<boolean>("desktop-lyrics-lock", (ev) => {
        if (active) setLocked(ev.payload);
      });
      if (!active) {
        u1();
        u2();
        return;
      }
      unsubUpdate = u1;
      unsubLock = u2;
      sendDesktopLyricsCommand("sync-lyrics");
    });

    return () => {
      active = false;
      unsubUpdate?.();
      unsubLock?.();
    };
  }, []);

  const primary = data.line || (data.songName ? `${data.songName}${data.artist ? ` - ${data.artist}` : ""}` : "FlowSound");
  const secondary = data.trans || data.nextLine;
  const style = STYLES[pref.themeIdx] ?? STYLES[0];

  return (
    <div
      onMouseDown={(e) => {
        if (locked || (e.target as HTMLElement).closest("button")) return;
        if (e.buttons === 1) void windowStartDragging();
      }}
      className={`group w-screen h-screen flex flex-col items-center justify-center px-5 py-2 select-none rounded-2xl transition-all duration-200 ${
        pref.frosted
          ? "bg-[#0e1018]/66 backdrop-blur-xl ring-1 ring-white/12"
          : locked
            ? ""
            : "hover:bg-[#0e1018]/68 hover:backdrop-blur-xl hover:ring-1 hover:ring-white/12"
      } ${locked ? "" : "cursor-grab active:cursor-grabbing"}`}
    >
      {/* 悬停极简控制条 */}
      {!locked && (
        <div className="flex items-center gap-1 mb-1 opacity-0 group-hover:opacity-100 transition-opacity duration-200">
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
            className="size-6 rounded-full grid place-items-center bg-white/92 text-[#101018] hover:bg-white cursor-pointer"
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

          <span className="w-px h-3 bg-white/15 mx-1" />

          <button
            type="button"
            title="缩小字号"
            onClick={() => updatePref({ size: Math.max(18, pref.size - 2) })}
            className="size-6 rounded-full grid place-items-center text-white/75 hover:text-white hover:bg-white/15 cursor-pointer"
          >
            <Minus className="size-3" />
          </button>
          <button
            type="button"
            title="放大字号"
            onClick={() => updatePref({ size: Math.min(34, pref.size + 2) })}
            className="size-6 rounded-full grid place-items-center text-white/75 hover:text-white hover:bg-white/15 cursor-pointer"
          >
            <Plus className="size-3" />
          </button>
          <button
            type="button"
            title={`切换配色（当前：${style.label}）`}
            onClick={() => updatePref({ themeIdx: (pref.themeIdx + 1) % STYLES.length })}
            className="size-6 rounded-full grid place-items-center text-white/75 hover:text-white hover:bg-white/15 cursor-pointer"
          >
            <Palette className="size-3" />
          </button>
          <button
            type="button"
            title={pref.frosted ? "切为纯透明背景" : "开启毛玻璃底框"}
            onClick={() => updatePref({ frosted: !pref.frosted })}
            className={`size-6 rounded-full grid place-items-center cursor-pointer ${
              pref.frosted ? "text-white bg-white/18" : "text-white/70 hover:text-white hover:bg-white/15"
            }`}
          >
            <Square className="size-2.5" />
          </button>
          <button
            type="button"
            title="锁定鼠标穿透（可在系统托盘解锁）"
            onClick={() => void setDesktopLyricsLock(true)}
            className="size-6 rounded-full grid place-items-center text-white/75 hover:text-white hover:bg-white/15 cursor-pointer"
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

      {/* 主行歌词 */}
      <p
        className={`w-full text-center font-bold tracking-wide leading-tight truncate px-2 ${style.className}`}
        style={{
          fontSize: pref.size,
          textShadow: pref.themeIdx === 1 ? undefined : style.shadow,
          filter: pref.themeIdx === 1 ? "drop-shadow(0 2px 8px rgba(0,0,0,0.92))" : undefined,
        }}
      >
        {primary}
      </p>

      {/* 译文或下一句预览 */}
      {secondary && (
        <p
          className="w-full text-center text-[13.5px] font-medium text-white/80 truncate mt-1 px-4"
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
