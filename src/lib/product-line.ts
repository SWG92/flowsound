import { isTauri } from "./backend";

export type ProductVariant = "desktop-tauri" | "web-browser" | "lyrics-overlay";

export interface ProductCapabilities {
  /** 原生无框窗口控制栏 */
  nativeWindowChrome: boolean;
  /** 独立 OS 透明置顶桌面歌词窗 */
  nativeFloatingLyrics: boolean;
  /** 页内可拖动悬浮歌词条（Web 变体） */
  inAppFloatingLyrics: boolean;
  /** Rust 离线磁盘下载 + .lrc 歌词 + 离线封面自动优先播放 */
  offlineDiskDownload: boolean;
  /** 浏览器直链下载回退 */
  browserFileDownload: boolean;
  /** 本机文件夹无损音频扫描 */
  localFolderScan: boolean;
  /** 系统托盘与全局媒体键 */
  trayAndMediaKeys: boolean;
}

export interface ProductProfile {
  variant: ProductVariant;
  displayName: string;
  capabilities: ProductCapabilities;
}

/**
 * FlowSound 软件产品线（SPL）配置层：
 * 以同一套播放状态机、歌词引擎、歌单曲库与玻璃设计体系为核心复用资产，
 * 通过可变性配置驱动桌面原生版、Web 浏览器版与独立悬浮歌词窗等产品形态。
 */
export function getProductProfile(): ProductProfile {
  if (typeof window !== "undefined") {
    const mode = new URLSearchParams(window.location.search).get("window");
    if (mode === "lyrics") {
      return {
        variant: "lyrics-overlay",
        displayName: "FlowSound 桌面歌词",
        capabilities: {
          nativeWindowChrome: false,
          nativeFloatingLyrics: true,
          inAppFloatingLyrics: false,
          offlineDiskDownload: false,
          browserFileDownload: false,
          localFolderScan: false,
          trayAndMediaKeys: false,
        },
      };
    }
  }

  if (isTauri()) {
    return {
      variant: "desktop-tauri",
      displayName: "FlowSound Desktop",
      capabilities: {
        nativeWindowChrome: true,
        nativeFloatingLyrics: true,
        inAppFloatingLyrics: false,
        offlineDiskDownload: true,
        browserFileDownload: false,
        localFolderScan: true,
        trayAndMediaKeys: true,
      },
    };
  }

  return {
    variant: "web-browser",
    displayName: "FlowSound Web",
    capabilities: {
      nativeWindowChrome: false,
      nativeFloatingLyrics: false,
      inAppFloatingLyrics: true,
      offlineDiskDownload: false,
      browserFileDownload: true,
      localFolderScan: false,
      trayAndMediaKeys: false,
    },
  };
}
