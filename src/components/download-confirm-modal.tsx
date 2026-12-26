import { useEffect, useState } from "react";
import { Download, FolderOpen, Music2, X } from "lucide-react";
import { usePlayerStore } from "@/lib/store";
import { AUDIO_QUALITY, type AudioQuality } from "@/lib/constants";
import { PLATFORMS } from "@/lib/platforms/types";
import { isTauri } from "@/lib/backend";
import { coverImage, fallbackCover } from "@/lib/utils";
import type { Song } from "@/lib/types";

const QUALITY_ENTRIES = Object.entries(AUDIO_QUALITY) as [
  AudioQuality,
  (typeof AUDIO_QUALITY)[AudioQuality],
][];

function Cover({ song, className }: { song: Song; className: string }) {
  return (
    <div className={`rounded-xl overflow-hidden bg-[var(--bg-elevated)] shrink-0 shadow-sm ${className}`}>
      {song.album?.picUrl ? (
        <img src={coverImage(song, 160)} onError={fallbackCover} alt="" decoding="async" referrerPolicy="no-referrer" className="w-full h-full object-cover" />
      ) : (
        <div className="w-full h-full grid place-items-center text-[var(--text-muted)]">
          <Music2 className="size-5 opacity-50" />
        </div>
      )}
    </div>
  );
}

function SinglePreview({ song }: { song: Song }) {
  const artists = song.artists?.map((a) => a.name).join(" / ") || "未知歌手";
  const plat = PLATFORMS[song.platform || "netease"];
  return (
    <div className="flex items-center gap-3 p-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
      <Cover song={song} className="size-12" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 min-w-0">
          <p className="text-sm font-semibold truncate">{song.name}</p>
          {plat?.short && (
            <span className="shrink-0 text-[10px] leading-none px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-muted)]">
              {plat.short}
            </span>
          )}
        </div>
        <p className="text-xs text-[var(--text-secondary)] truncate mt-0.5">
          {artists}
          {song.album?.name ? ` · ${song.album.name}` : ""}
        </p>
      </div>
    </div>
  );
}

function BatchPreview({ songs }: { songs: Song[] }) {
  const names = songs.slice(0, 3).map((s) => `「${s.name}」`).join("");
  return (
    <div className="flex items-center gap-3 p-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
      <div className="relative h-12 w-[4.5rem] shrink-0" aria-hidden="true">
        {songs.slice(0, 3).map((s, i) => (
          <div key={i} className="absolute top-0" style={{ left: i * 12, zIndex: 3 - i }}>
            <Cover song={s} className="size-12 ring-2 ring-[var(--modal-bg)]" />
          </div>
        ))}
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">
          共 <span className="text-[var(--accent)] tabular-nums">{songs.length}</span> 首歌曲
        </p>
        <p className="text-xs text-[var(--text-secondary)] truncate mt-0.5">
          {names}
          {songs.length > 3 ? " 等" : ""}
        </p>
      </div>
    </div>
  );
}

export function DownloadConfirmModal() {
  const song = usePlayerStore((s) => s.pendingDownloadSong);
  const batch = usePlayerStore((s) => s.pendingBatchDownload);
  const defaultQuality = usePlayerStore((s) => s.audioQuality);
  const downloadsDir = usePlayerStore((s) => s.downloadsDir);
  const configDir = usePlayerStore((s) => s.sourcesConfig.downloadDir);
  const cancel = usePlayerStore((s) => s.cancelDownloadConfirm);
  const downloadSong = usePlayerStore((s) => s.downloadSong);
  const downloadSongs = usePlayerStore((s) => s.downloadSongs);

  const [quality, setQuality] = useState<AudioQuality>(defaultQuality);
  const open = !!song || !!batch?.length;

  useEffect(() => {
    if (open) setQuality(defaultQuality);
  }, [open, song, batch, defaultQuality]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        cancel();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, cancel]);

  if (!open) return null;

  const desktop = isTauri();
  const saveDir = downloadsDir || configDir || "系统音乐目录 / FlowSound / Downloads";
  const isBatch = !song && !!batch;

  const handleConfirm = () => {
    if (song) {
      const target = song;
      cancel();
      void downloadSong(target, quality);
    } else if (batch) {
      const targets = batch;
      cancel();
      void downloadSongs(targets, quality);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[135] bg-black/55 backdrop-blur-sm grid place-items-center p-4"
      onClick={cancel}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={isBatch ? "确认批量下载" : "确认下载歌曲"}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl border border-[var(--border-strong)] bg-[var(--modal-bg)] text-[var(--text-primary)] backdrop-blur-2xl shadow-[var(--shadow-elevated)] p-5 space-y-4"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <Download className="size-4 text-[var(--accent)]" />
            {isBatch ? "确认批量离线下载" : "确认离线下载"}
          </h2>
          <button
            type="button"
            aria-label="关闭下载确认"
            onClick={cancel}
            className="size-8 rounded-lg grid place-items-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* 曲目信息预览 */}
        {song ? <SinglePreview song={song} /> : batch ? <BatchPreview songs={batch} /> : null}

        {/* 下载音质选择 */}
        <div className="space-y-2">
          <p className="text-xs font-medium text-[var(--text-secondary)]">选择下载音质</p>
          <div className="grid grid-cols-4 gap-1.5">
            {QUALITY_ENTRIES.map(([k, v]) => {
              const active = quality === k;
              return (
                <button
                  key={k}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setQuality(k)}
                  className={`flex flex-col items-center justify-center py-2 px-1 rounded-xl border text-xs transition-all cursor-pointer ${
                    active
                      ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] font-semibold"
                      : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  <span>{v.label}</span>
                  <span className="text-[10px] opacity-75 tabular-nums mt-0.5">{v.short}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 保存说明 */}
        <div className="flex items-start gap-2 text-[11px] text-[var(--text-muted)] leading-relaxed px-1">
          <FolderOpen className="size-3.5 shrink-0 mt-0.5" />
          <span className="min-w-0 break-all">
            {desktop
              ? `将连同同步 LRC 歌词与封面保存至：${saveDir}${isBatch ? "（同时下载 2 首，已下载的自动跳过）" : ""}`
              : isBatch
                ? "将依次解析所选音质音频流并通过浏览器保存，浏览器可能询问是否允许多个下载"
                : "将解析所选音质音频流并通过浏览器保存到本地"}
          </span>
        </div>

        {/* 操作按钮 */}
        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={cancel}
            className="h-9 px-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
          >
            取消
          </button>
          <button
            type="button"
            autoFocus
            onClick={handleConfirm}
            className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-[var(--accent)] text-[var(--accent-fg)] text-xs font-semibold hover:opacity-90 active:scale-[0.98] shadow-sm cursor-pointer transition-all"
          >
            <Download className="size-3.5" />
            {isBatch ? `下载 ${batch!.length} 首` : "确认下载"}
          </button>
        </div>
      </div>
    </div>
  );
}
