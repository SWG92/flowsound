import { useCallback, useEffect, useState } from "react";
import {
  Lock,
  LockOpen,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  X,
  Palette,
  Type,
  Check,
} from "lucide-react";
import { interpolateAnchorLyricTime } from "@/lib/audio-transitions";
import {
  getDesktopLyricsState,
  sendDesktopLyricsCommand,
  setDesktopLyricsLock,
  windowStartDragging,
  type DesktopLyricsPayload,
} from "@/lib/backend";
import {
  LYRICS_COLOR_PRESETS,
  LYRICS_SIZE_MAX,
  LYRICS_SIZE_MIN,
  LYRICS_SIZE_PRESETS,
  clampLyricsSize,
  loadFloatingLyricsPref,
  normalizeLyricsColor,
  saveFloatingLyricsPref,
  type FloatingLyricsPref,
} from "@/lib/floating-lyrics-pref";
import { FloatingKaraokeText } from "./player/floating-karaoke-text";

const INITIAL: DesktopLyricsPayload = {
  songName: "FlowSound",
  artist: "",
  playing: false,
  line: "FlowSound · 流动之声",
  trans: "",
  nextLine: "",
};

type ActivePanel = "color" | "size" | null;

/**
 * 独立透明置顶桌面悬浮歌词窗（Tauri v2 WebviewWindow `desktop-lyrics`）：
 * - 默认纯净透明只留歌词，鼠标悬停或展开调色/字号浮层时显现紧凑操作栏；
 * - 锁定仅锁定窗口位置并隐藏播控防误触，悬停时仍可一键点击「解锁歌词」，永不锁死；
 * - 调色盘按钮与字号大小按钮分别弹出自定义颜色选择器（预设 + 自由取色）与字号滑块/挡位选择器。
 */
export function DesktopLyricsWindow() {
  const [data, setData] = useState<DesktopLyricsPayload>(INITIAL);
  const [locked, setLocked] = useState(false);
  const [panel, setPanel] = useState<ActivePanel>(null);
  const [pref, setPref] = useState<FloatingLyricsPref>(() => loadFloatingLyricsPref(26));

  const updatePref = (patch: Partial<FloatingLyricsPref>) => {
    setPref((prev) => {
      const next: FloatingLyricsPref = {
        size: patch.size !== undefined ? clampLyricsSize(patch.size, prev.size) : prev.size,
        color: patch.color !== undefined ? normalizeLyricsColor(patch.color) : prev.color,
      };
      saveFloatingLyricsPref(next);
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
        if (active) {
          setLocked(ev.payload);
          if (ev.payload) setPanel(null);
        }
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

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPanel(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const handleSetLock = (nextLocked: boolean) => {
    setLocked(nextLocked);
    if (nextLocked) setPanel(null);
    void setDesktopLyricsLock(nextLocked).catch(() => {});
  };

  const primary =
    data.line ||
    (data.songName ? `${data.songName}${data.artist ? ` - ${data.artist}` : ""}` : "FlowSound");
  const secondary = data.trans || data.nextLine;
  const customHex = pref.color.startsWith("#") ? pref.color : "#ffffff";
  const panelOpen = !locked && panel !== null;

  const getTime = useCallback(
    () =>
      interpolateAnchorLyricTime(
        data.lyricTime,
        data.sentAtMs,
        Date.now(),
        data.playing,
        data.speed
      ),
    [data.lyricTime, data.sentAtMs, data.playing, data.speed]
  );

  return (
    <div
      onMouseDown={(e) => {
        const target = e.target as HTMLElement;
        if (target.closest("button, input, label, [data-no-drag]")) return;
        if (panel !== null) setPanel(null);
        if (locked) return;
        if (e.buttons === 1) void windowStartDragging();
      }}
      className={`group w-screen h-screen flex flex-col items-center justify-center px-5 py-2 select-none rounded-2xl transition-colors duration-150 ${
        panelOpen
          ? "bg-[#0e1018]/78 backdrop-blur-xl ring-1 ring-white/15"
          : locked
            ? "hover:bg-[#0e1018]/36 hover:ring-1 hover:ring-white/10"
            : "hover:bg-[#0e1018]/70 hover:backdrop-blur-xl hover:ring-1 hover:ring-white/14"
      } ${locked ? "cursor-default" : "cursor-grab active:cursor-grabbing"}`}
    >
      {/* 顶部控制区：未锁定显示完整极简控制条；锁定后悬停清晰显示可点击的「解锁歌词」胶囊 */}
      <div
        data-no-drag
        className={`relative flex flex-col items-center mb-1.5 transition-opacity duration-150 ${
          panelOpen ? "opacity-100" : "opacity-0 group-hover:opacity-100"
        }`}
      >
        {locked ? (
          <button
            type="button"
            aria-label="解锁桌面歌词"
            onClick={() => handleSetLock(false)}
            className="inline-flex items-center gap-1.5 h-7 px-3 rounded-full bg-[#12141e]/88 hover:bg-[#1c2030] border border-white/20 text-[11px] font-medium text-white/90 hover:text-white shadow-lg cursor-pointer transition-colors"
          >
            <LockOpen className="size-3 text-amber-300" />
            已锁定位置 · 点击解锁
          </button>
        ) : (
          <>
            <div className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/35 border border-white/10">
              <button
                type="button"
                title="上一首"
                aria-label="上一首"
                onClick={() => sendDesktopLyricsCommand("prev")}
                className="size-6 rounded-full grid place-items-center text-white/80 hover:text-white hover:bg-white/15 cursor-pointer"
              >
                <SkipBack className="size-3 fill-current" />
              </button>
              <button
                type="button"
                title={data.playing ? "暂停" : "播放"}
                aria-label={data.playing ? "暂停" : "播放"}
                onClick={() => sendDesktopLyricsCommand("playpause")}
                className="size-6 rounded-full grid place-items-center bg-white/95 text-[#101018] hover:bg-white cursor-pointer"
              >
                {data.playing ? (
                  <Pause className="size-3 fill-current" />
                ) : (
                  <Play className="size-3 fill-current ml-0.5" />
                )}
              </button>
              <button
                type="button"
                title="下一首"
                aria-label="下一首"
                onClick={() => sendDesktopLyricsCommand("next")}
                className="size-6 rounded-full grid place-items-center text-white/80 hover:text-white hover:bg-white/15 cursor-pointer"
              >
                <SkipForward className="size-3 fill-current" />
              </button>

              <span className="w-px h-3 bg-white/15 mx-1" />

              {/* 单一调色盘按钮：点击展开颜色选择器 */}
              <button
                type="button"
                title="歌词配色"
                aria-label="歌词配色"
                aria-expanded={panel === "color"}
                onClick={() => setPanel((p) => (p === "color" ? null : "color"))}
                className={`h-6 px-2 rounded-full inline-flex items-center gap-1 text-[11px] cursor-pointer transition-colors ${
                  panel === "color"
                    ? "bg-white/22 text-white"
                    : "text-white/80 hover:text-white hover:bg-white/15"
                }`}
              >
                <Palette className="size-3" />
                <span
                  className="size-2.5 rounded-full ring-1 ring-white/40"
                  style={{
                    background:
                      pref.color === "gradient"
                        ? "linear-gradient(135deg,#ff7aa2,#c4b5fd,#67e8f9)"
                        : pref.color,
                  }}
                />
              </button>

              {/* 单一字号大小按钮：点击展开字号选择器 */}
              <button
                type="button"
                title={`字号大小（当前 ${pref.size}px）`}
                aria-label="字号大小"
                aria-expanded={panel === "size"}
                onClick={() => setPanel((p) => (p === "size" ? null : "size"))}
                className={`h-6 px-2 rounded-full inline-flex items-center gap-1 text-[11px] tabular-nums cursor-pointer transition-colors ${
                  panel === "size"
                    ? "bg-white/22 text-white"
                    : "text-white/80 hover:text-white hover:bg-white/15"
                }`}
              >
                <Type className="size-3" />
                <span>{pref.size}</span>
              </button>

              <span className="w-px h-3 bg-white/15 mx-1" />

              <button
                type="button"
                title="锁定位置（悬停歌词可随时解锁）"
                aria-label="锁定歌词位置"
                onClick={() => handleSetLock(true)}
                className="size-6 rounded-full grid place-items-center text-white/75 hover:text-white hover:bg-white/15 cursor-pointer"
              >
                <Lock className="size-3" />
              </button>
              <button
                type="button"
                title="隐藏桌面歌词"
                aria-label="隐藏桌面歌词"
                onClick={() => sendDesktopLyricsCommand("close")}
                className="size-6 rounded-full grid place-items-center text-white/75 hover:text-rose-300 hover:bg-white/15 cursor-pointer"
              >
                <X className="size-3.5" />
              </button>
            </div>

            {/* 配色选择面板 */}
            {panel === "color" && (
              <div
                role="region"
                aria-label="选择歌词颜色"
                className="mt-1.5 flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#141724]/95 border border-white/18 shadow-xl"
              >
                {LYRICS_COLOR_PRESETS.map((c) => {
                  const active = pref.color === c.value;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      title={c.label}
                      aria-label={c.label}
                      aria-pressed={active}
                      onClick={() => updatePref({ color: c.value })}
                      className={`size-5 rounded-full grid place-items-center cursor-pointer transition-transform ${
                        active
                          ? "scale-115 ring-2 ring-white ring-offset-1 ring-offset-[#141724]"
                          : "hover:scale-110 ring-1 ring-white/25"
                      }`}
                      style={{ background: c.swatch }}
                    >
                      {active && <Check className="size-3 text-[#10121a] stroke-[3]" />}
                    </button>
                  );
                })}
                <span className="w-px h-4 bg-white/15" />
                <label
                  title="自定义颜色"
                  className="inline-flex items-center gap-1.5 text-[11px] text-white/80 hover:text-white cursor-pointer"
                >
                  <span>自定义</span>
                  <input
                    type="color"
                    aria-label="自定义歌词颜色"
                    value={customHex}
                    onChange={(e) => updatePref({ color: e.target.value })}
                    className="size-5 rounded-full border-0 bg-transparent p-0 cursor-pointer"
                  />
                </label>
              </div>
            )}

            {/* 字号选择面板 */}
            {panel === "size" && (
              <div
                role="region"
                aria-label="调整歌词字号"
                className="mt-1.5 flex items-center gap-2.5 px-3 py-1.5 rounded-xl bg-[#141724]/95 border border-white/18 shadow-xl"
              >
                <div className="flex items-center gap-1">
                  {LYRICS_SIZE_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      aria-pressed={pref.size === preset.size}
                      onClick={() => updatePref({ size: preset.size })}
                      className={`px-2 py-0.5 rounded-md text-[11px] cursor-pointer transition-colors ${
                        pref.size === preset.size
                          ? "bg-white text-[#10121a] font-semibold"
                          : "bg-white/10 text-white/75 hover:text-white hover:bg-white/18"
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                <input
                  type="range"
                  aria-label="歌词字号滑块"
                  min={LYRICS_SIZE_MIN}
                  max={LYRICS_SIZE_MAX}
                  step={1}
                  value={pref.size}
                  onChange={(e) => updatePref({ size: Number(e.target.value) })}
                  className="w-28 h-1 accent-white cursor-pointer"
                />
                <span className="text-[11px] text-white/85 tabular-nums w-8 text-right">
                  {pref.size}px
                </span>
              </div>
            )}
          </>
        )}
      </div>

      {/* 主行歌词 */}
      <FloatingKaraokeText
        key={`${data.songName}-${data.line}-${data.endTime ?? ""}`}
        text={primary}
        syllables={data.line ? data.syllables : undefined}
        endTime={data.endTime}
        playing={data.playing}
        pref={pref}
        getTime={getTime}
        className="w-full text-center font-bold tracking-wide leading-tight truncate px-2 py-0.5"
      />

      {/* 译文或下一句预览 */}
      {secondary && (
        <p
          className="w-full text-center text-[13.5px] font-medium text-white/82 truncate mt-1 px-4"
          style={{
            textShadow: "0 1px 8px rgba(0,0,0,0.92), 0 0 2px rgba(0,0,0,0.98)",
          }}
        >
          {secondary}
        </p>
      )}
    </div>
  );
}
