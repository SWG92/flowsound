"use client";

import { useRef, useState } from "react";
import { Download, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/components/ui/toast";
import { MAX_HISTORY } from "@/lib/constants";
import { applyMerge, BackupError, exportBackup, parseBackup, previewMerge, readLibrary } from "@/lib/library-backup";
import { scheduleDesktopLibrarySave } from "@/lib/desktop-library";
import { songKey } from "@/lib/song-list";
import { usePlayerStore } from "@/lib/store";

function downloadBackup(local: ReturnType<typeof readLibrary>) {
  const blob = new Blob([exportBackup(local.data)], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `flowsound-backup-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
}

export function ExportLibraryButton() {
  const { showToast } = useToast();
  function handleExport() {
    try {
      downloadBackup(readLibrary(localStorage));
      showToast("已发起备份下载", "success");
    } catch (error) {
      showToast(error instanceof BackupError ? error.message : "无法导出，请检查浏览器存储和下载权限", "error");
    }
  }
  return (
    <Button variant="outline" size="sm" onClick={handleExport} className="cursor-pointer">
      <Download className="mr-1" />导出
    </Button>
  );
}

type Preview = {
  filename: string;
  backup: ReturnType<typeof parseBackup>;
  local: ReturnType<typeof readLibrary>;
};

export function ImportLibraryButton() {
  const fileInput = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [includeLegacy, setIncludeLegacy] = useState(false);
  const { showToast } = useToast();
  const merge = preview && previewMerge(preview.local.data, preview.backup, MAX_HISTORY, includeLegacy);

  async function handleFile(file: File) {
    if (file.size > 16 * 1024 * 1024) {
      showToast("请选择不超过 16 MB 的备份文件", "error");
      return;
    }
    setReading(true);
    try {
      const backup = parseBackup(await file.text());
      setIncludeLegacy(false);
      setPreview({ filename: file.name, backup, local: readLibrary(localStorage) });
    } catch (error) {
      showToast(error instanceof BackupError ? error.message : "无法读取文件，请检查 JSON 格式和存储权限", "error");
    } finally {
      setReading(false);
    }
  }

  function handleMerge() {
    if (!preview || !merge?.hasChanges) return;
    try {
      const { data, changes } = merge;
      applyMerge(localStorage, preview.local, data, downloadBackup);
      // 只更新受影响的切片，不刷新页面或中断当前播放。
      usePlayerStore.setState({
        ...(changes.blacklist && { blacklist: data.flowsound_blacklist }),
        ...(changes.favorites && {
          favoriteSongs: data.flowsound_favorite_songs,
          favorites: data.flowsound_favorite_songs.map((s) => s.id),
          favoriteKeys: data.flowsound_favorite_songs.map(songKey),
        }),
        ...(changes.history && { playHistory: data.flowsound_history }),
        ...(changes.counts && { playCounts: data.flowsound_play_counts }),
      });
      if (changes.playlists || changes.tracks) {
        window.dispatchEvent(new Event("flowsound:playlists-changed"));
      }
      scheduleDesktopLibrarySave();
      showToast("已合并到本机音乐库", "success");
    } catch (error) {
      showToast(error instanceof BackupError ? error.message : "合并失败，请检查浏览器存储权限和本机数据", "error");
    } finally {
      setPreview(null);
    }
  }

  return (
    <>
      <input
        ref={fileInput}
        type="file"
        accept=".json,application/json"
        className="hidden"
        aria-label="选择 FlowSound 备份文件"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleFile(file);
          e.target.value = "";
        }}
      />
      <Button variant="outline" size="sm" disabled={reading} onClick={() => fileInput.current?.click()} className="cursor-pointer">
        <Upload className="mr-1" />{reading ? "读取中…" : "导入"}
      </Button>
      <Dialog open={!!preview} onOpenChange={(open) => { if (!open) setPreview(null); }}>
        <DialogContent className="glass">
          {preview && merge && (
            <>
              <DialogHeader className="min-w-0 pr-6">
                <DialogTitle>预览导入</DialogTitle>
                <DialogDescription className="truncate">{preview.filename}</DialogDescription>
              </DialogHeader>
              <dl className="grid grid-cols-2 gap-x-5 gap-y-3 rounded-xl bg-primary/5 p-3 text-sm">
                {[
                  ["新增歌单", merge.changes.playlists],
                  ["歌单新增歌曲", merge.changes.tracks],
                  ["新增收藏", merge.changes.favorites],
                  ["新增黑名单", merge.changes.blacklist],
                  ["新增播放记录", merge.changes.history],
                  ["更新播放次数", merge.changes.counts],
                ].map(([label, value]) => (
                  <div key={label} className="flex justify-between gap-1">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="font-medium tabular-nums">{value}</dd>
                  </div>
                ))}
              </dl>
              {preview.backup.legacyBlacklist && (
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="mt-1 accent-primary"
                    checked={includeLegacy}
                    onChange={(e) => setIncludeLegacy(e.target.checked)}
                  />
                  导入旧版黑名单，可能包含已移除的歌曲
                </label>
              )}
              <p className="text-xs leading-relaxed text-muted-foreground">
                {merge.hasChanges
                  ? `同名或同 ID 歌单合并去重，保留本机顺序。播放记录优先保留本机最近 ${MAX_HISTORY} 首，播放次数取较高值，最多保留 300 首。合并前会自动下载本机已有数据的备份。`
                  : "没有可新增或更新的数据，本机音乐库将保持不变。"}
              </p>
              <div className="flex justify-end gap-2">
                <Button variant="ghost" onClick={() => setPreview(null)}>取消</Button>
                <Button disabled={!merge.hasChanges} onClick={handleMerge}>确认合并</Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
