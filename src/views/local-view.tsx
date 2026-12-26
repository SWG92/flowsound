import { useMemo, useState } from "react";
import {
  FolderPlus,
  RotateCw,
  Play,
  Shuffle,
  X,
  HardDrive,
  Search,
  Download,
  FolderOpen,
  Trash2,
  CheckCircle2,
  Loader2,
  Music2,
} from "lucide-react";
import { usePlayerStore } from "@/lib/store";
import { useToastStore } from "@/lib/toast-store";
import { isTauri, openDownloadsFolder, pickLocalFolder } from "@/lib/backend";
import { shuffle } from "@/lib/roaming";
import { songKey } from "@/lib/song-list";
import { coverImage, fallbackCover } from "@/lib/utils";
import { TrackTable } from "@/components/track-table";

function fmtMB(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 MB";
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function LocalView() {
  const localSongs = usePlayerStore((s) => s.localSongs);
  const scanning = usePlayerStore((s) => s.localScanning);
  const downloads = usePlayerStore((s) => s.downloads);
  const downloadingKeys = usePlayerStore((s) => s.downloadingKeys);
  const batchDownload = usePlayerStore((s) => s.batchDownload);
  const downloadsDir = usePlayerStore((s) => s.downloadsDir);
  const downloadsTotalBytes = usePlayerStore((s) => s.downloadsTotalBytes);
  const folders = usePlayerStore((s) => s.sourcesConfig.localFolders);
  const updateSourcesConfig = usePlayerStore((s) => s.updateSourcesConfig);
  const rescanLocalMusic = usePlayerStore((s) => s.rescanLocalMusic);
  const refreshDownloads = usePlayerStore((s) => s.refreshDownloads);
  const deleteDownloaded = usePlayerStore((s) => s.deleteDownloaded);
  const currentSong = usePlayerStore((s) => s.currentSong);
  const playSong = usePlayerStore((s) => s.playSong);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const showToast = useToastStore((s) => s.showToast);

  const [tab, setTab] = useState<"downloads" | "folders">("downloads");
  const [filter, setFilter] = useState("");
  const desktop = isTauri();

  const downloadedSongs = useMemo(() => downloads.map((d) => d.song), [downloads]);

  const filteredLocal = useMemo(() => {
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

  const filteredDownloads = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return downloads;
    return downloads.filter(
      (d) =>
        d.song.name.toLowerCase().includes(q) ||
        d.song.artists.some((a) => a.name.toLowerCase().includes(q)) ||
        d.format.toLowerCase().includes(q)
    );
  }, [downloads, filter]);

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

  const handleChangeDownloadDir = async () => {
    if (!desktop) {
      showToast("离线下载目录配置请在桌面版中使用", "info");
      return;
    }
    const picked = await pickLocalFolder();
    if (!picked) return;
    await updateSourcesConfig({ downloadDir: picked });
    await refreshDownloads();
    showToast("已更新离线下载保存目录", "success");
  };

  const handleRemoveFolder = async (dir: string) => {
    await updateSourcesConfig({ localFolders: folders.filter((f) => f !== dir) });
    await rescanLocalMusic();
    showToast("已移除文件夹", "info");
  };

  const handlePlayAll = (doShuffle: boolean) => {
    const source = tab === "downloads" ? filteredDownloads.map((d) => d.song) : filteredLocal;
    if (!source.length) return;
    const queue = doShuffle ? shuffle(source) : source;
    void playSong(queue[0], queue, queue);
  };

  return (
    <div className="h-full flex flex-col min-h-0 px-5 md:px-6 pt-4 pb-2 gap-3.5">
      {/* 顶部玻璃 Hero 标题 + 分段标签 + 工具栏 */}
      <div className="shrink-0 rounded-2xl border border-[var(--border-subtle)] bg-gradient-to-r from-[var(--accent)]/10 via-[var(--bg-surface)] to-[var(--bg-surface)] px-4.5 py-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="size-12 rounded-2xl bg-[var(--accent-soft)] border border-[var(--border-subtle)] text-[var(--accent)] grid place-items-center shrink-0">
              {tab === "downloads" ? <Download className="size-5" /> : <HardDrive className="size-5" />}
            </div>
            <div className="min-w-0">
              <h1 className="text-xl font-bold tracking-tight flex items-center gap-2.5">
                本地与下载
                <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-secondary)] tabular-nums">
                  下载 {downloads.length} · 本地 {localSongs.length}
                </span>
              </h1>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5 truncate">
                下载歌曲自动保存音频、同步 LRC 歌词与封面，断网时也能直接秒播
              </p>
            </div>
          </div>

          <div className="inline-flex items-center p-1 rounded-xl bg-[var(--bg-elevated)]/80 border border-[var(--border-subtle)]">
            <button
              type="button"
              aria-pressed={tab === "downloads"}
              onClick={() => setTab("downloads")}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-all ${
                tab === "downloads"
                  ? "bg-[var(--accent)] text-[var(--accent-fg)] shadow-sm"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Download className="size-3.5" />离线下载
              {downloads.length > 0 && <span className={`tabular-nums ${tab === "downloads" ? "opacity-85" : "opacity-60"}`}>{downloads.length}</span>}
            </button>
            <button
              type="button"
              aria-pressed={tab === "folders"}
              onClick={() => setTab("folders")}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-all ${
                tab === "folders"
                  ? "bg-[var(--accent)] text-[var(--accent-fg)] shadow-sm"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <HardDrive className="size-3.5" />本地文件夹
              {localSongs.length > 0 && <span className={`tabular-nums ${tab === "folders" ? "opacity-85" : "opacity-60"}`}>{localSongs.length}</span>}
            </button>
          </div>
        </div>

        {/* 工具条 */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-3 border-t border-[var(--border-subtle)]">
        <div className="flex flex-wrap items-center gap-2">
          {tab === "downloads" ? (
            <>
              <button
                type="button"
                disabled={!filteredDownloads.length}
                onClick={() => handlePlayAll(false)}
                className="inline-flex items-center gap-1.5 h-8 px-4 rounded-xl bg-[var(--accent)] text-white text-xs font-semibold hover:opacity-90 disabled:opacity-35 cursor-pointer"
              >
                <Play className="size-3.5 fill-current" />播放全部
              </button>
              <button
                type="button"
                disabled={!filteredDownloads.length}
                onClick={() => handlePlayAll(true)}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-medium hover:bg-[var(--bg-hover)] disabled:opacity-35 cursor-pointer"
              >
                <Shuffle className="size-3.5" />随机
              </button>
              {desktop && (
                <>
                  <button
                    type="button"
                    onClick={() => void openDownloadsFolder()}
                    className="inline-flex items-center gap-1.5 h-8 px-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-medium hover:bg-[var(--bg-hover)] cursor-pointer"
                  >
                    <FolderOpen className="size-3.5" />打开目录
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleChangeDownloadDir()}
                    className="inline-flex items-center gap-1.5 h-8 px-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-medium hover:bg-[var(--bg-hover)] cursor-pointer"
                  >
                    更改目录
                  </button>
                </>
              )}
              {downloadsTotalBytes > 0 && (
                <span className="text-xs text-[var(--text-muted)] tabular-nums pl-1">
                  共占 {fmtMB(downloadsTotalBytes)}
                </span>
              )}
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => void handleAddFolder()}
                className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-xl bg-[var(--accent)] text-white text-xs font-semibold hover:opacity-90 cursor-pointer"
              >
                <FolderPlus className="size-3.5" />添加文件夹
              </button>
              <button
                type="button"
                disabled={scanning || !folders.length}
                onClick={() => void rescanLocalMusic()}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-medium hover:bg-[var(--bg-hover)] disabled:opacity-35 cursor-pointer"
              >
                <RotateCw className={`size-3.5 ${scanning ? "animate-spin" : ""}`} />
                {scanning ? "扫描中…" : "重新扫描"}
              </button>
              {localSongs.length > 0 && (
                <button
                  type="button"
                  onClick={() => handlePlayAll(false)}
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs font-medium hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  <Play className="size-3.5 fill-current" />播放全部
                </button>
              )}
            </>
          )}
        </div>

        <div className="flex items-center gap-2 h-8 px-2.5 rounded-xl bg-[var(--bg-elevated)]/80 border border-[var(--border-subtle)] w-52">
          <Search className="size-3.5 text-[var(--text-muted)] shrink-0" />
          <input
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="筛选歌名、歌手、格式…"
            className="flex-1 min-w-0 bg-transparent text-xs outline-none placeholder:text-[var(--text-muted)]"
          />
        </div>
        </div>
      </div>

      {/* 下载目录提示 */}
      {tab === "downloads" && downloadsDir && (
        <p className="text-[11px] text-[var(--text-muted)] truncate shrink-0" title={downloadsDir}>
          保存目录：{downloadsDir}
        </p>
      )}

      {/* 正在进行的下载任务提示 */}
      {tab === "downloads" && downloadingKeys.length > 0 && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-[var(--accent-soft)] border border-[var(--accent)]/30 text-xs shrink-0"
        >
          <span className="inline-flex items-center gap-2 font-medium text-[var(--text-primary)]">
            <Loader2 className="size-3.5 animate-spin text-[var(--accent)] shrink-0" />
            {batchDownload
              ? `批量下载进行中（已完成 ${batchDownload.done + batchDownload.failed} / ${batchDownload.total} 首）`
              : `正在下载 ${downloadingKeys.length} 首歌曲…`}
          </span>
          {batchDownload && batchDownload.failed > 0 && (
            <span className="text-rose-400 tabular-nums shrink-0">失败 {batchDownload.failed} 首</span>
          )}
        </div>
      )}

      {/* 文件夹标签 */}
      {tab === "folders" && folders.length > 0 && (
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

      {/* 内容区 */}
      {tab === "downloads" ? (
        filteredDownloads.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center text-[var(--text-muted)] gap-2.5">
            <Download className="size-11 opacity-25" />
            <p className="text-sm text-[var(--text-secondary)]">
              {downloads.length === 0 ? "还没有离线下载的歌曲" : "没有匹配的已下载歌曲"}
            </p>
            <p className="text-xs opacity-75 text-center max-w-sm">
              在任意歌曲列表悬停、右键菜单或播放页点击「下载」图标，即可把音乐连同歌词保存到本机，无网络也能随时听
            </p>
          </div>
        ) : (
          <div className="flex-1 min-h-0 overflow-y-auto space-y-1 pr-1">
            {filteredDownloads.map((rec) => {
              const active = !!currentSong && songKey(currentSong) === songKey(rec.song);
              const handleActivate = () => {
                if (active) togglePlay();
                else void playSong(rec.song, downloadedSongs, downloadedSongs);
              };
              return (
              <div
                key={rec.songKey}
                onDoubleClick={handleActivate}
                className={`group flex items-center gap-3 px-3 py-2 rounded-xl transition-colors cursor-pointer ${
                  active ? "bg-[var(--bg-active)]" : "hover:bg-[var(--bg-hover)]"
                }`}
              >
                <button
                  type="button"
                  onClick={handleActivate}
                  className="size-10 rounded-lg overflow-hidden bg-[var(--bg-elevated)] shrink-0 relative cursor-pointer"
                >
                  {rec.song.album?.picUrl ? (
                    <img
                      src={rec.song.album.picUrl.startsWith("http://127.0.0.1:") ? rec.song.album.picUrl : coverImage(rec.song, 160)}
                      onError={fallbackCover}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full grid place-items-center text-[var(--text-muted)]">
                      <Music2 className="size-4 opacity-50" />
                    </div>
                  )}
                </button>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <p className={`text-[13px] font-medium truncate ${active ? "text-[var(--accent)]" : ""}`}>{rec.song.name}</p>
                    <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/12 text-emerald-400 shrink-0">
                      <CheckCircle2 className="size-2.5" />{rec.format}
                    </span>
                    {rec.lrcPath && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-muted)] shrink-0">
                        含歌词
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-[var(--text-secondary)] truncate mt-0.5">
                    {rec.song.artists.map((a) => a.name).join(" / ")} · {fmtMB(rec.sizeBytes)}
                  </p>
                </div>
                <button
                  type="button"
                  title="删除本地离线文件"
                  aria-label={`删除 ${rec.song.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (window.confirm(`删除「${rec.song.name}」的本地离线文件？`)) {
                      void deleteDownloaded(rec.songKey);
                    }
                  }}
                  className="size-8 rounded-lg grid place-items-center text-[var(--text-muted)] opacity-0 group-hover:opacity-100 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer transition-all"
                >
                  <Trash2 className="size-3.5" />
                </button>
              </div>
              );
            })}
          </div>
        )
      ) : folders.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center text-[var(--text-muted)] gap-3">
          <HardDrive className="size-11 opacity-25" />
          <p className="text-sm text-[var(--text-secondary)]">还没有添加本地音乐文件夹</p>
          <p className="text-xs opacity-70">添加后会自动读取音频标签、同目录 LRC 歌词与内嵌专辑封面</p>
          <button
            type="button"
            onClick={() => void handleAddFolder()}
            className="mt-1 inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-[var(--accent)] text-white text-xs font-semibold hover:opacity-90 cursor-pointer"
          >
            <FolderPlus className="size-4" />选择文件夹
          </button>
        </div>
      ) : (
        <TrackTable songs={filteredLocal} showSource emptyText="该文件夹下未发现支持的音频文件" />
      )}
    </div>
  );
}
