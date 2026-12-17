import type { PlatformAdapter } from "./types";
import type { Song, LyricLine } from "@/lib/types";
import { FETCH_TIMEOUT } from "@/lib/constants";
import { parseLRC } from "@/lib/parse-lrc";

const KG_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  Referer: "https://m.kugou.com/",
};

async function fetchJSON<T>(url: string, signal = AbortSignal.timeout(FETCH_TIMEOUT)): Promise<T> {
  const res = await fetch(url, { headers: KG_HEADERS, signal });
  if (!res.ok) throw new Error(`KuGou HTTP ${res.status}`);
  return res.json();
}

// 保留旧版 ID 算法，避免已有歌单和收藏失效。
function songIdFromHash(hash: string): number {
  let num = 0;
  for (let i = 0; i < Math.min(hash.length, 8); i++) {
    num = (num << 4) + parseInt(hash[i], 16);
  }
  return Math.abs(num) % 2147483647;
}

type KuGouTrack = {
  hash: string;
  songname: string;
  singername: string;
  album_name: string;
  duration: number;
  trans_param?: { union_cover?: string };
  pay_type?: number;
};

// 搜索结果自带封面模板。按 album_id 拼图只会得到同一张占位图。
function albumCover(template?: string) {
  if (typeof template !== "string" || !/^https?:\/\/[a-z0-9-]+\.kugou\.com\//i.test(template)) return "";
  return template.replace(/^http:/i, "https:").replace("{size}", "400");
}

export const kugouAdapter: PlatformAdapter = {
  async search(keywords, page, limit, signal) {
    const { status, data } = await fetchJSON<{
      status: number;
      data: { info: KuGouTrack[]; total: number };
    }>(
      `https://mobiles.kugou.com/api/v3/search/song?format=json&keyword=${encodeURIComponent(keywords)}&page=${page}&pagesize=${limit}&showtype=1`,
      signal
    );
    if (status !== 1 || !Array.isArray(data?.info) || !Number.isSafeInteger(data.total)) {
      throw new Error("Invalid KuGou search response");
    }

    const songs: Song[] = data.info
      .filter((item) => item.hash && item.songname && item.pay_type !== 3)
      .map((item) => ({
        id: songIdFromHash(item.hash),
        name: item.songname,
        artists: (item.singername || "")
          .split(/[、,，/／&]/)
          .map((n) => n.trim())
          .filter(Boolean)
          .slice(0, 5)
          .map((n) => ({ id: 0, name: n })),
        album: {
          id: 0,
          name: item.album_name || "",
          picUrl: albumCover(item.trans_param?.union_cover),
        },
        duration: item.duration * 1000,
        platform: "kugou",
        platformId: item.hash,
      }));

    return { songs, total: data.total, hasMore: page * limit < data.total };
  },

  async getSongUrl(platformId) {
    const data = await fetchJSON<{ url?: string }>(
      `https://m.kugou.com/app/i/getSongInfo.php?hash=${platformId}&cmd=playInfo`
    );
    return data.url || "";
  },

  async getLyrics(platformId) {
    const res = await fetch(
      `https://m.kugou.com/app/i/krc.php?hash=${platformId}&cmd=100&timelength=999999`,
      { headers: KG_HEADERS, signal: AbortSignal.timeout(FETCH_TIMEOUT) }
    );
    if (!res.ok) throw new Error(`KuGou lyric HTTP ${res.status}`);
    const raw = (await res.text()).trim();
    if (!raw || raw.startsWith("<")) return [];

    // KRC 每个字前还有相对时间和时长；普通 LRC 则复用多时间戳解析。
    const lines: LyricLine[] = [];
    for (const match of raw.matchAll(/\[(\d+),\d+\](.*)/g)) {
      const text = match[2].replace(/<\d+,\d+,\d+>/g, "").trim();
      if (text && text !== "//") lines.push({ time: Number(match[1]) / 1000, text });
    }
    return lines.length ? lines.sort((a, b) => a.time - b.time) : parseLRC(raw);
  },
};
