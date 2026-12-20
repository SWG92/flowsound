import type { MusicPlatform } from "../types";

export const PLATFORMS: Record<MusicPlatform, { id: MusicPlatform; name: string; short: string }> = {
  netease: { id: "netease", name: "网易云", short: "网易云" },
  qq: { id: "qq", name: "QQ音乐", short: "QQ" },
  kugou: { id: "kugou", name: "酷狗", short: "酷狗" },
  bilibili: { id: "bilibili", name: "B站音频", short: "B站" },
  local: { id: "local", name: "本地音乐", short: "本地" },
  custom: { id: "custom", name: "自定义源", short: "自定义" },
};
