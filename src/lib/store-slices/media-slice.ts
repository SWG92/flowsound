import type { AudioQuality } from "../constants";
import { useToastStore } from "../toast-store";
import { songKey } from "../song-list";
import {
  deleteDownloadedTrack,
  downloadSongToDisk,
  getDownloadsSummary,
  getLocalMusic,
  getSourcesConfig,
  invalidateResolvedAudio,
  isTauri,
  resolveSongAudio,
  saveSourcesConfig,
  scanLocalMusic,
} from "../backend";
import type { Song, SourcesConfig } from "../types";
import { forgetDeadTracks } from "./dead-tracks";
import type { MediaSlice, PlayerState, SliceCreator } from "./types";

const DEFAULT_SOURCES: SourcesConfig = {
  neteaseCookie: "",
  qqCookie: "",
  customSourceUrl: "",
  localFolders: [],
  downloadDir: "",
  closeAction: "tray",
};

/** 桌面端批量下载并发数：兼顾速度与音源平台限流 */
const BATCH_CONCURRENCY = 2;
/** 网页端连续触发浏览器下载的间隔，避免被浏览器拦截为批量弹窗 */
const WEB_BATCH_GAP_MS = 600;

const toast = (msg: string, type: "info" | "success" | "warning" | "error") =>
  useToastStore.getState().showToast(msg, type);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 过滤出真正需要下载的曲目：非本地、未下载、未在下载中，按 songKey 去重 */
export function downloadableSongs(songs: Song[], state: Pick<PlayerState, "downloadedKeys" | "downloadingKeys">): Song[] {
  const skip = new Set([...state.downloadedKeys, ...state.downloadingKeys]);
  const out: Song[] = [];
  for (const s of songs) {
    if (s.platform === "local") continue;
    const k = songKey(s);
    if (skip.has(k)) continue;
    skip.add(k);
    out.push(s);
  }
  return out;
}

export const createMediaSlice: SliceCreator<MediaSlice> = (set, get) => {
  const markDownloading = (keys: string[]) =>
    set((s) => ({ downloadingKeys: [...new Set([...s.downloadingKeys, ...keys])] }));
  const unmarkDownloading = (key: string) =>
    set((s) => ({ downloadingKeys: s.downloadingKeys.filter((k) => k !== key) }));

  /** 执行单曲下载（调用方需先 markDownloading），返回是否成功；silent 时不弹单曲 toast */
  const runDownload = async (song: Song, quality: AudioQuality, silent: boolean): Promise<boolean> => {
    const key = songKey(song);
    try {
      if (!isTauri()) {
        // 网页端变体：解析流后触发浏览器下载
        const resolved = await resolveSongAudio(song, quality);
        if (!resolved?.url) throw new Error("暂无可下载音源");
        const a = document.createElement("a");
        a.href = resolved.url;
        a.download = `${song.artists.map((ar) => ar.name).join("、")} - ${song.name}.mp3`;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.click();
        if (!silent) toast(`已开始下载「${song.name}」`, "success");
        return true;
      }
      // 桌面端变体：Rust 引擎落盘 + 自动保存 .lrc 歌词与封面，离线自动优先秒播
      await downloadSongToDisk(song, quality);
      invalidateResolvedAudio(song);
      if (!silent) {
        await get().refreshDownloads();
        toast(`已离线保存「${song.name}」（含歌词与封面）`, "success");
      }
      return true;
    } catch (e) {
      if (!silent) {
        const fallback = isTauri() ? "下载失败，请稍后重试" : "下载失败";
        toast(e instanceof Error ? e.message : fallback, "error");
      }
      return false;
    } finally {
      unmarkDownloading(key);
    }
  };

  return {
    localSongs: [],
    localScanning: false,
    downloads: [],
    downloadedKeys: [],
    downloadsDir: "",
    downloadsTotalBytes: 0,
    downloadingKeys: [],
    pendingDownloadSong: null,
    pendingBatchDownload: null,
    batchDownload: null,
    sourcesConfig: DEFAULT_SOURCES,

    initSources: async () => {
      try {
        const cfg = await getSourcesConfig();
        set({ sourcesConfig: cfg });
        await get().refreshDownloads();
        if (cfg.localFolders.length > 0) {
          const tracks = await getLocalMusic();
          set({ localSongs: tracks });
        }
      } catch { /* ignore */ }
    },

    refreshDownloads: async () => {
      if (!isTauri()) return;
      try {
        const summary = await getDownloadsSummary();
        set({
          downloads: summary.items,
          downloadedKeys: summary.items.map((i) => i.songKey),
          downloadsDir: summary.dir,
          downloadsTotalBytes: summary.totalBytes,
        });
      } catch { /* ignore */ }
    },

    requestDownload: (song) => {
      if (song.platform === "local") {
        toast("该歌曲已在本地曲库中", "info");
        return;
      }
      const key = songKey(song);
      if (get().downloadedKeys.includes(key)) {
        toast(`「${song.name}」已下载到本地，断网也能直接播`, "info");
        return;
      }
      if (get().downloadingKeys.includes(key)) return;
      set({ pendingDownloadSong: song, pendingBatchDownload: null });
    },

    requestBatchDownload: (songs) => {
      const todo = downloadableSongs(songs, get());
      if (todo.length === 0) {
        toast("所选歌曲均已下载、正在下载或为本地歌曲", "info");
        return;
      }
      if (todo.length === 1) {
        get().requestDownload(todo[0]);
        return;
      }
      set({ pendingBatchDownload: todo, pendingDownloadSong: null });
    },

    cancelDownloadConfirm: () => set({ pendingDownloadSong: null, pendingBatchDownload: null }),

    downloadSong: async (song, qualityOverride) => {
      if (song.platform === "local") {
        toast("该歌曲已在本地曲库中", "info");
        return;
      }
      const key = songKey(song);
      if (get().downloadedKeys.includes(key)) {
        toast(`「${song.name}」已下载到本地，断网也能直接播`, "info");
        return;
      }
      if (get().downloadingKeys.includes(key)) return;
      const pending = get().pendingDownloadSong;
      if (pending && songKey(pending) === key) set({ pendingDownloadSong: null });
      const quality = qualityOverride ?? get().audioQuality;
      markDownloading([key]);
      if (isTauri()) toast(`正在下载「${song.name}」到本地…`, "info");
      await runDownload(song, quality, false);
    },

    downloadSongs: async (songs, qualityOverride) => {
      set({ pendingBatchDownload: null });
      const todo = downloadableSongs(songs, get());
      if (!todo.length) return;
      if (todo.length === 1) {
        await get().downloadSong(todo[0], qualityOverride);
        return;
      }
      const quality = qualityOverride ?? get().audioQuality;
      // 全部先标记为下载中，列表立即显示排队转圈，防止重复点击
      markDownloading(todo.map(songKey));
      const progress = { total: todo.length, done: 0, failed: 0 };
      set({ batchDownload: { ...progress } });
      toast(`开始批量下载 ${todo.length} 首歌曲`, "info");

      const desktop = isTauri();
      let cursor = 0;
      const worker = async () => {
        while (cursor < todo.length) {
          const song = todo[cursor++];
          if (!desktop && progress.done + progress.failed > 0) await sleep(WEB_BATCH_GAP_MS);
          const ok = await runDownload(song, quality, true);
          if (ok) progress.done++;
          else progress.failed++;
          set({ batchDownload: { ...progress } });
        }
      };
      await Promise.all(
        Array.from({ length: desktop ? Math.min(BATCH_CONCURRENCY, todo.length) : 1 }, worker)
      );

      await get().refreshDownloads();
      set({ batchDownload: null });
      if (progress.failed === 0) {
        toast(desktop ? `已离线保存 ${progress.done} 首歌曲（含歌词与封面）` : `已开始下载 ${progress.done} 首歌曲`, "success");
      } else {
        toast(`批量下载完成：成功 ${progress.done} 首，失败 ${progress.failed} 首`, progress.done ? "warning" : "error");
      }
    },

    deleteDownloaded: async (key) => {
      try {
        const ok = await deleteDownloadedTrack(key);
        if (ok) {
          await get().refreshDownloads();
          toast("已删除本地离线文件", "info");
        }
      } catch {
        toast("删除本地文件失败", "error");
      }
    },

    updateSourcesConfig: async (patch) => {
      const merged: SourcesConfig = { ...get().sourcesConfig, ...patch };
      const saved = await saveSourcesConfig(merged);
      forgetDeadTracks();
      set({ sourcesConfig: saved, deadKeys: [] });
    },

    rescanLocalMusic: async () => {
      set({ localScanning: true });
      try {
        const songs = await scanLocalMusic();
        set({ localSongs: songs, localScanning: false });
      } catch {
        set({ localScanning: false });
      }
    },
  };
};
