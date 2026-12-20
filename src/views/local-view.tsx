import { useMemo, useState } from "react";
import { FolderPlus, RotateCw, Play, Shuffle, X, HardDrive, Search } from "lucide-react";
import { usePlayerStore } from "@/lib/store";
import { useToastStore } from "@/lib/toast-store";
import { isTauri, pickLocalFolder } from "@/lib/backend";
import { shuffle } from "@/lib/roaming";
import { TrackTable } from "@/components/track-table";

export function LocalView() {
  const localSongs = usePlayerStore((s) => s.localSongs);
  const scanning = usePlayerStore((s) => s.localScanning);
  const folders = usePlayerStore((s) => s.sourcesConfig.localFolders);
  const updateSourcesConfig = usePlayerStore((s) => s.updateSourcesConfig);
  const rescanLocalMusic = usePlayerStore((s) => s.rescanLocalMusic);
  const playSong = usePlayerStore((s) => s.playSong);
  const showToast = useToastStore((s) => s.showToast);

  const [filter, setFilter] = useState("");
  const desktop = isTauri();

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return localSongs;
    return localSongs.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.artists.some((a) => a.name.toLowerCase().includes(q)) ||
        s.album.name.toLowerCase().includes(q) ||
        (s.format || "").toLowerCase().includes(q)
    );
  }, [localSongs, filter]);

  const handleAddFolder = async () => {
    if (!desktop) {
      showToast("本地文件夹扫描请在桌面版中使用", "info");
      return;
    }
    const picked = await pickLocalFolder();
    if (!picked) return;
    if (folders.includes(picked)) {
      showToast("该文件夹已在扫描列表中", "info");
      return;
    }
    await updateSourcesConfig({ localFolders: [...folders, picked] });
    await rescanLocalMusic();
    showToast("已添加并完成扫描", "success");
  };

  const handleRemoveFolder = async (dir: string) => {
    await updateSourcesConfig({ localFolders: folders.filter((f) => f !== dir) });
    await rescanLocalMusic();
    showToast("已移除文件夹", "info");
  };

  const handlePlayAll = (doShuffle: boolean) => {
    if (!filtered.length) return;
    const queue = doShuffle ? shuffle(filtered) : filtered;
    void playSong(queue[0], queue, queue);
  };

  return (
    <div className="h-full flex flex-col min-h-0 px-6 pt-5 pb-2 gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2.5">
            本地音乐
            <span className="text-xs font-normal text-[var(--text-muted)] tabular-nums">
              {localSongs.length} 首
            </span>
          </h1>
          <p className="text-xs text-[var(--text-secondary)] mt-1">
            直读本机 MP3 / FLAC / WAV / M4A / OGG，零网络延迟与无损音质
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleAddFolder()}
            className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-[var(--accent)] text-white text-xs font-semibold hover:opacity-90 cursor-pointer"
          >
            <FolderPlus className="size-3.5" />添加文件夹
          </button>
          <button
            type="button"
            disabled={scanning || !folders.length}
            onClick={() => void rescanLocalMusic()}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-medium hover:bg-[var(--bg-hover)] disabled:opacity-35 cursor-pointer"
          >
            <RotateCw className={`size-3.5 ${scanning ? "animate-spin" : ""}`} />
            {scanning ? "扫描中…" : "重新扫描"}
          </button>
        </div>
      </div>

      {/* 已选文件夹标签 + 操作条 */}
      {folders.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {folders.map((dir) => (
            <span
              key={dir}
              className="inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--text-secondary)] max-w-xs"
            >
              <HardDrive className="size-3 shrink-0 opacity-70" />
              <span className="truncate" title={dir}>{dir}</span>
              <button
                type="button"
                aria-label={`移除 ${dir}`}
                onClick={() => void handleRemoveFolder(dir)}
                className="size-4 rounded grid place-items-center hover:text-rose-400 cursor-pointer"
              >
                <X className="size-3" />
              </button>
            </span>
          ))}
        </div>
      )}

      {localSongs.length > 0 && (
        <div className="flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handlePlayAll(false)}
              className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs font-medium hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              <Play className="size-3.5 fill-current" />播放全部
            </button>
            <button
              type="button"
              onClick={() => handlePlayAll(true)}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-medium hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              <Shuffle className="size-3.5" />随机
            </button>
          </div>
          <div className="flex items-center gap-2 h-8 px-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] w-56">
            <Search className="size-3.5 text-[var(--text-muted)]" />
            <input
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="筛选歌名、歌手、FLAC…"
              className="flex-1 min-w-0 bg-transparent text-xs outline-none placeholder:text-[var(--text-muted)]"
            />
          </div>
        </div>
      )}

      {folders.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center text-[var(--text-muted)] gap-3">
          <HardDrive className="size-11 opacity-25" />
          <p className="text-sm text-[var(--text-secondary)]">还没有添加本地音乐文件夹</p>
          <p className="text-xs opacity-70">添加后会自动读取音频标签与内嵌专辑封面，离线秒播</p>
          <button
            type="button"
            onClick={() => void handleAddFolder()}
            className="mt-1 inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[var(--accent)] text-white text-xs font-semibold hover:opacity-90 cursor-pointer"
          >
            <FolderPlus className="size-4" />选择文件夹
          </button>
        </div>
      ) : (
        <TrackTable songs={filtered} showSource emptyText="该文件夹下未发现支持的音频文件" />
      )}
    </div>
  );
}
