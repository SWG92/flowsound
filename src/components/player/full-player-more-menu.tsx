import {
  CheckCircle2,
  Clock,
  Disc3,
  Download,
  FileSearch,
  Languages,
  Loader2,
  MessageCircle,
  Radio,
  Repeat,
  Repeat1,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import { formatLyricOffset } from "@/lib/lyric-time";
import { PLATFORMS } from "@/lib/platforms/types";
import type { MusicPlatform, PlayMode, Song } from "@/lib/types";

const MODE_META: Record<PlayMode, { icon: typeof Repeat; label: string }> = {
  list: { icon: Repeat, label: "列表循环" },
  single: { icon: Repeat1, label: "单曲循环" },
  shuffle: { icon: Shuffle, label: "随机播放" },
};

interface FullPlayerMoreMenuProps {
  currentSong: Song;
  activePlat: MusicPlatform;
  qualityBadge: string;
  sourceChoices: MusicPlatform[];
  switchingSource: MusicPlatform | null;
  vinylMode: boolean;
  playMode: PlayMode;
  floatingLyricsOn: boolean;
  hasLyrics: boolean;
  hasTrans: boolean;
  lyricTrans: boolean;
  hasWordByWord: boolean;
  hasOffset: boolean;
  hasDurationDrift: boolean;
  lyricOffset: number;
  isDownloaded: boolean;
  isDownloading: boolean;
  onClose: () => void;
  onSwitchSource: (platform: MusicPlatform) => void;
  onToggleVinyl: () => void;
  onCycleMode: () => void;
  onToggleFloatingLyrics: () => void;
  onToggleTrans: () => void;
  onOpenCalibration: () => void;
  onOpenLyricPicker: () => void;
  onOpenEQ: () => void;
  onOpenComments?: () => void;
  onRequestDownload: (song: Song) => void;
}

export function FullPlayerMoreMenu({
  currentSong,
  activePlat,
  qualityBadge,
  sourceChoices,
  switchingSource,
  vinylMode,
  playMode,
  floatingLyricsOn,
  hasLyrics,
  hasTrans,
  lyricTrans,
  hasWordByWord,
  hasOffset,
  hasDurationDrift,
  lyricOffset,
  isDownloaded,
  isDownloading,
  onClose,
  onSwitchSource,
  onToggleVinyl,
  onCycleMode,
  onToggleFloatingLyrics,
  onToggleTrans,
  onOpenCalibration,
  onOpenLyricPicker,
  onOpenEQ,
  onOpenComments,
  onRequestDownload,
}: FullPlayerMoreMenuProps) {
  const ModeIcon = MODE_META[playMode].icon;

  return (
    <>
      <div className="fixed inset-0 z-30" onClick={onClose} />
      <div className="absolute right-0 bottom-full mb-2.5 w-62 rounded-2xl border border-white/14 bg-[#11131d]/94 backdrop-blur-2xl shadow-[0_28px_68px_rgba(0,0,0,0.72)] p-2 z-40 text-[12.5px]">
        {/* 音源与音质状态栏（替代主画面常驻胶囊） */}
        <div className="px-2 py-1.5 flex items-center justify-between gap-2 text-[11px] text-white/50">
          <span className="inline-flex items-center gap-1.5">
            {switchingSource ? (
              <Loader2 className="size-3 animate-spin text-white/80" />
            ) : (
              <Radio className="size-3" />
            )}
            <span>
              {PLATFORMS[activePlat]?.name ?? activePlat} · {qualityBadge}
            </span>
          </span>
          {hasWordByWord && (
            <span className="inline-flex items-center gap-1 text-amber-200/90">
              <Sparkles className="size-2.5" />
              逐字歌词
            </span>
          )}
        </div>

        {/* 单行紧凑音源胶囊切换 */}
        {currentSong.platform !== "local" && (
          <div className="grid grid-cols-4 gap-1 px-1 pb-2">
            {sourceChoices.map((p) => (
              <button
                key={p}
                type="button"
                title={`切换至${PLATFORMS[p].name}`}
                onClick={() => {
                  onClose();
                  onSwitchSource(p);
                }}
                className={`h-7 rounded-lg text-[11.5px] cursor-pointer transition-colors ${
                  activePlat === p
                    ? "bg-white/20 text-white font-semibold"
                    : "bg-white/[0.05] text-white/68 hover:bg-white/12 hover:text-white"
                }`}
              >
                {PLATFORMS[p].short}
              </button>
            ))}
          </div>
        )}

        {/* 2x2 快捷控制磁贴（收纳顶栏与播控行低频开关） */}
        <div className="grid grid-cols-2 gap-1 px-1 pb-2">
          <button
            type="button"
            onClick={onToggleVinyl}
            className={`h-8.5 px-2.5 rounded-xl flex items-center gap-2 text-xs cursor-pointer transition-colors ${
              vinylMode
                ? "bg-white/18 text-white font-medium"
                : "bg-white/[0.05] text-white/75 hover:bg-white/11"
            }`}
          >
            <Disc3 className="size-3.5 shrink-0" />
            <span className="truncate">{vinylMode ? "黑胶唱片" : "经典封面"}</span>
          </button>

          <button
            type="button"
            onClick={onCycleMode}
            title="切换播放模式"
            className={`h-8.5 px-2.5 rounded-xl flex items-center gap-2 text-xs cursor-pointer transition-colors ${
              playMode !== "list"
                ? "bg-white/18 text-white font-medium"
                : "bg-white/[0.05] text-white/75 hover:bg-white/11"
            }`}
          >
            <ModeIcon className="size-3.5 shrink-0" />
            <span className="truncate">{MODE_META[playMode].label}</span>
          </button>

          <button
            type="button"
            onClick={onToggleFloatingLyrics}
            className={`h-8.5 px-2.5 rounded-xl flex items-center gap-2 text-xs cursor-pointer transition-colors ${
              floatingLyricsOn
                ? "bg-white/18 text-white font-medium"
                : "bg-white/[0.05] text-white/75 hover:bg-white/11"
            }`}
          >
            <span className="text-[11px] font-bold leading-none w-3.5 text-center shrink-0">
              词
            </span>
            <span className="truncate">悬浮歌词</span>
          </button>

          {hasLyrics && hasTrans ? (
            <button
              type="button"
              onClick={onToggleTrans}
              className={`h-8.5 px-2.5 rounded-xl flex items-center gap-2 text-xs cursor-pointer transition-colors ${
                lyricTrans
                  ? "bg-white/18 text-white font-medium"
                  : "bg-white/[0.05] text-white/75 hover:bg-white/11"
              }`}
            >
              <Languages className="size-3.5 shrink-0" />
              <span className="truncate">{lyricTrans ? "隐藏译文" : "显示译文"}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenEQ();
              }}
              className="h-8.5 px-2.5 rounded-xl flex items-center gap-2 text-xs bg-white/[0.05] text-white/75 hover:bg-white/11 cursor-pointer transition-colors"
            >
              <SlidersHorizontal className="size-3.5 shrink-0" />
              <span className="truncate">十段均衡器</span>
            </button>
          )}
        </div>

        <div className="border-t border-white/10 pt-1 space-y-0.5">
                  {hasLyrics && (
                    <button
                      type="button"
                      aria-label="校准歌词时间偏移"
                      onClick={() => {
                        onClose();
                        onOpenCalibration();
                      }}
                      className="w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-xs text-white/85 hover:bg-white/10 cursor-pointer transition-colors"
                    >
                      <span className="flex items-center gap-2.5">
                        <Clock className="size-3.5 text-white/70" />
                        <span>歌词时间校准</span>
                      </span>
                      <span className="inline-flex items-center gap-1.5 font-mono text-[11px] tabular-nums text-white/55">
                        {hasDurationDrift && (
                          <span className="size-1.5 rounded-full bg-amber-300" />
                        )}
                        {hasOffset ? formatLyricOffset(lyricOffset) : "0.0s"}
                      </span>
                    </button>
                  )}

                  {currentSong.platform !== "local" && (
                    <button
                      type="button"
                      aria-label="更换歌词版本"
                      onClick={() => {
                        onClose();
                        onOpenLyricPicker();
                      }}
                      className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs text-white/85 hover:bg-white/10 cursor-pointer transition-colors"
                    >
                      <FileSearch className="size-3.5 text-white/70" />
                      <span>更换歌词版本</span>
                    </button>
                  )}

          {hasLyrics && hasTrans && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenEQ();
              }}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs text-white/85 hover:bg-white/10 cursor-pointer transition-colors"
            >
              <SlidersHorizontal className="size-3.5 text-white/70" />
              <span>十段均衡器</span>
            </button>
          )}

          {currentSong.platform !== "local" && onOpenComments && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenComments();
              }}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs text-white/85 hover:bg-white/10 cursor-pointer transition-colors"
            >
              <MessageCircle className="size-3.5 text-white/70" />
              <span>听友乐评</span>
            </button>
          )}

          {currentSong.platform !== "local" && (
            <button
              type="button"
              disabled={isDownloading}
              onClick={() => {
                onClose();
                onRequestDownload(currentSong);
              }}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs text-white/85 hover:bg-white/10 disabled:opacity-50 cursor-pointer transition-colors"
            >
              {isDownloading ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : isDownloaded ? (
                <CheckCircle2 className="size-3.5 text-emerald-400" />
              ) : (
                <Download className="size-3.5 text-white/70" />
              )}
              <span>
                {isDownloaded ? "已离线下载" : isDownloading ? "正在下载…" : "离线下载"}
              </span>
            </button>
          )}
        </div>
      </div>
    </>
  );
}
