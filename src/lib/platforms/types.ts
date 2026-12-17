// 音乐平台抽象层类型定义

import type { Song, SearchResult, LyricLine, MusicPlatform } from "@/lib/types";

/** 平台信息 */
export interface PlatformInfo {
  id: MusicPlatform;
  name: string;
  color: string;     // 主题色（Tailwind CSS 类名）
  icon: string;       // emoji 图标
  enabled: boolean;
}

/** 所有平台的元数据 */
export const PLATFORMS: Record<MusicPlatform, PlatformInfo> = {
  netease: {
    id: "netease",
    name: "网易云",
    color: "bg-red-500",
    icon: "☁️",
    enabled: true,
  },
  qq: {
    id: "qq",
    name: "QQ音乐",
    color: "bg-emerald-500",
    icon: "🎵",
    enabled: true,
  },
  kugou: {
    id: "kugou",
    name: "酷狗",
    color: "bg-blue-500",
    icon: "🎤",
    enabled: true,
  },
};

/** 平台适配器 —— 每个平台实现此接口 */
export interface PlatformAdapter {
  /** 搜索歌曲 */
  search(
    keywords: string,
    page: number,
    limit: number,
    signal: AbortSignal
  ): Promise<SearchResult>;

  /** 获取歌曲播放 URL（br 为目标码率，如 "320000"；仅网易云支持，其他平台忽略） */
  getSongUrl(songId: string, br?: string): Promise<string>;

  /** 获取歌词 */
  getLyrics(songId: string): Promise<LyricLine[]>;

  /** 部分批次失败仍可返回已有曲目，但不能把残缺歌单写入缓存。 */
  getPlaylistDetail?(listId: string): Promise<{ tracks: Song[]; partial: boolean }>;
}
