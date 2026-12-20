import { fetchPlaylistSongs, searchPlatform } from "./backend";
import { mergeSongs, playableSongs } from "./song-list";
import type { Song } from "./types";

export interface RoamingGenre {
  id: string;
  label: string;
  desc: string;
  /** 酷狗流派补充关键词（单词，避免多词空结果） */
  kw: string;
  /** 实测有效的网易云官方榜单与精选歌单 ID */
  playlists: string[];
  accent: string;
}

export const ROAMING_GENRES: RoamingGenre[] = [
  {
    id: "cn-pop",
    label: "华语流行",
    kw: "华语流行",
    desc: "华语热门精选，流行与国风兼收",
    playlists: ["3778678", "8661866203", "12892248640"],
    accent: "from-rose-500/25 via-fuchsia-500/15 to-transparent",
  },
  {
    id: "western",
    label: "欧美热歌",
    kw: "英文流行",
    desc: "Billboard 与全球流媒体精选热单",
    playlists: ["2809513713", "60198"],
    accent: "from-sky-500/25 via-indigo-500/15 to-transparent",
  },
  {
    id: "rock",
    label: "摇滚",
    kw: "摇滚",
    desc: "吉他失真与热血现场，从经典到独立摇滚",
    playlists: ["5059633707", "8186425024", "2884035"],
    accent: "from-orange-500/25 via-red-500/15 to-transparent",
  },
  {
    id: "folk",
    label: "民谣",
    kw: "民谣",
    desc: "人文吟唱与木吉他，故事都在歌里",
    playlists: ["5059661515", "6666506290"],
    accent: "from-amber-500/25 via-emerald-500/10 to-transparent",
  },
  {
    id: "electronic",
    label: "电子",
    kw: "电音",
    desc: "低频律动，Deep House 到全球电音榜",
    playlists: ["1978921795", "3812895", "17916709370"],
    accent: "from-violet-500/25 via-cyan-500/15 to-transparent",
  },
  {
    id: "rap",
    label: "说唱",
    kw: "说唱",
    desc: "中文说唱热单与节拍律动",
    playlists: ["991319590", "2250011882"],
    accent: "from-yellow-500/25 via-rose-500/15 to-transparent",
  },
  {
    id: "acg",
    label: "ACG / 二次元",
    kw: "动漫",
    desc: "燃曲、OP/ED 与治愈系二次元旋律",
    playlists: ["71385702", "745956260"],
    accent: "from-pink-500/25 via-violet-500/15 to-transparent",
  },
  {
    id: "jazz",
    label: "爵士",
    kw: "爵士",
    desc: "微醺酒馆与名盘试音碟里的温柔旋律",
    playlists: ["8447786200", "71384707"],
    accent: "from-amber-600/25 via-orange-400/15 to-transparent",
  },
  {
    id: "light",
    label: "轻音乐 / 古典",
    kw: "轻音乐",
    desc: "治愈系纯音乐与钢琴弦乐，让思绪放空",
    playlists: ["71384707", "12509832645"],
    accent: "from-teal-500/25 via-sky-400/15 to-transparent",
  },
  {
    id: "focus",
    label: "学习专注",
    kw: "纯音乐",
    desc: "自习与深夜编程伴侣，静心不扰",
    playlists: ["8207429796", "12509832645"],
    accent: "from-indigo-500/25 via-blue-500/15 to-transparent",
  },
  {
    id: "workout",
    label: "运动节奏",
    kw: "运动",
    desc: "高燃鼓点与中速步频，跟着节奏跑起来",
    playlists: ["8822626201", "1978921795"],
    accent: "from-emerald-500/25 via-lime-500/15 to-transparent",
  },
  {
    id: "sleep",
    label: "睡前舒缓",
    kw: "助眠",
    desc: "夜色轻拥，温柔旋律陪你安然入眠",
    playlists: ["6671216522", "8207429796"],
    accent: "from-purple-500/25 via-slate-500/15 to-transparent",
  },
];

export const ROAMING_POOL_LIMIT = 45;

const poolCache = new Map<string, { songs: Song[]; at: number }>();

/** Fisher-Yates 洗牌（返回新数组，不动原数组） */
export function shuffle<T>(arr: T[]): T[] {
  const result = [...arr];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function getCachedRoamingPool(genreId: string): Song[] | undefined {
  const hit = poolCache.get(genreId);
  if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.songs;
  return undefined;
}

/** 构建漫游曲池：多路官方榜单/精选歌单 + 酷狗关键词并行拉取 → 合并去重洗牌 */
export async function buildRoamingPool(genre: RoamingGenre, force = false): Promise<Song[]> {
  if (!force) {
    const cached = getCachedRoamingPool(genre.id);
    if (cached && cached.length > 0) return cached;
  }

  const tasks: Promise<Song[]>[] = [
    ...genre.playlists.map((id) => fetchPlaylistSongs(id).catch(() => [])),
    searchPlatform("kugou", genre.kw, 1, 12)
      .then((r) => r.songs || [])
      .catch(() => []),
  ];

  const results = await Promise.all(tasks);
  const merged = shuffle(playableSongs(mergeSongs(...results))).slice(0, ROAMING_POOL_LIMIT);
  if (merged.length > 0) {
    poolCache.set(genre.id, { songs: merged, at: Date.now() });
  }
  return merged;
}
