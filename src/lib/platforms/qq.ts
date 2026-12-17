import type { PlatformAdapter } from "./types";
import type { Song } from "@/lib/types";
import { FETCH_TIMEOUT } from "@/lib/constants";
import { alnumParam } from "@/lib/validate";
import { parseLRC } from "@/lib/parse-lrc";

const QQ_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  Referer: "https://y.qq.com/",
};

class ServiceUnavailable extends Error {}

async function fetchJSON<T>(url: string, signal = AbortSignal.timeout(FETCH_TIMEOUT)): Promise<T> {
  const res = await fetch(url, { headers: QQ_HEADERS, signal });
  if (res.status >= 500) throw new ServiceUnavailable();
  if (!res.ok) throw new Error(`QQ Music HTTP ${res.status}`);
  const data = await res.json();
  if (data?.code !== 0) throw new Error(`QQ Music code ${data?.code}`);
  return data;
}

// 保留旧版 ID 算法，避免已有歌单和收藏失效。
function songIdFromMid(mid: string): number {
  let hash = 0;
  for (let i = 0; i < mid.length; i++) {
    hash = ((hash << 5) - hash + mid.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

type QQTrack = {
  songmid: string;
  songname: string;
  singer?: { name: string }[];
  albumname?: string;
  albummid?: string;
  interval?: number;
  pay?: { payplay?: number };
};

type Detail = {
  mid: string;
  name: string;
  singer?: QQTrack["singer"];
  album?: { mid: string; name: string };
  interval?: number;
  pay?: { pay_play?: number };
};

// 联想接口只有歌曲 ID 和标题。用一次批量详情补齐时长、付费标记与封面，不逐首请求。
async function suggestedTracks(keywords: string, limit: number, signal: AbortSignal) {
  const suggestions = await fetchJSON<{ data?: { song?: { itemlist?: { mid: string }[] } } }>(
    `https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg?format=json&key=${encodeURIComponent(keywords)}`, signal
  );
  const items = suggestions.data?.song?.itemlist;
  if (!Array.isArray(items)) throw new ServiceUnavailable();
  const mids = [...new Set(items.map((item) => alnumParam(item.mid)).filter(Boolean))].slice(0, Math.min(10, limit));
  if (!mids.length) throw new ServiceUnavailable();
  const { data } = await fetchJSON<{ data: Detail[] }>(
    `https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg?format=json&songmid=${mids.join(",")}`, signal
  );
  if (!Array.isArray(data)) throw new ServiceUnavailable();
  const list: QQTrack[] = data.filter((item) => mids.includes(item.mid) && item.pay?.pay_play === 0)
    .map((item) => ({
      songmid: item.mid, songname: item.name, singer: item.singer, interval: item.interval,
      albummid: item.album?.mid, albumname: item.album?.name,
    }));
  if (!list.length) throw new ServiceUnavailable();
  return { list, totalnum: list.length, limited: true };
}

async function findTracks(keywords: string, page: number, limit: number, signal: AbortSignal) {
  try {
    // 共享总超时，只在首屏主搜索超时或服务异常时尝试联想。限流和明确的业务拒绝原样返回。
    const { data } = await fetchJSON<{ data: { song: { list: QQTrack[]; totalnum: number } } }>(
      `https://c.y.qq.com/soso/fcgi-bin/client_search_cp?format=json&platform=yqq.json&p=${page}&n=${limit}&w=${encodeURIComponent(keywords)}`,
      page === 1 ? AbortSignal.any([signal, AbortSignal.timeout(2500)]) : signal
    );
    const result = data?.song;
    if (!Array.isArray(result?.list) || !Number.isSafeInteger(result.totalnum)) {
      throw new Error("Invalid QQ Music search response");
    }
    return { ...result, limited: false };
  } catch (error) {
    if (page !== 1 || signal.aborted ||
      !(error instanceof ServiceUnavailable || (error instanceof Error && error.name === "TimeoutError"))) throw error;
    return suggestedTracks(keywords, limit, signal);
  }
}

export const qqAdapter: PlatformAdapter = {
  async search(keywords, page, limit, signal) {
    const result = await findTracks(keywords, page, limit, signal);

    const songs: Song[] = result.list
      .filter((item) => item.songmid && item.songname && item.pay?.payplay !== 1)
      .map((item) => ({
        id: songIdFromMid(item.songmid),
        name: item.songname,
        // 歌手详情页只支持网易云 ID，不能把 QQ 的 ID 用来打开另一位歌手。
        artists: (item.singer || []).map((s) => ({ id: 0, name: s.name || "未知歌手" })),
        album: {
          id: 0,
          name: item.albumname || "",
          picUrl: item.albummid
            ? `https://y.qq.com/music/photo_new/T002R300x300M000${item.albummid}.jpg`
            : "",
        },
        duration: (item.interval || 0) * 1000,
        fee: item.pay?.payplay ?? 0,
        platform: "qq",
        platformId: item.songmid,
      }));

    return { songs, total: result.totalnum, hasMore: page * limit < result.totalnum, ...(result.limited && { limited: true }) };
  },

  async getSongUrl(platformId) {
    if (!platformId || platformId === "0") return "";
    const reqData = JSON.stringify({
      req_0: {
        module: "vkey.GetVkeyServer",
        method: "CgiGetVkey",
        param: {
          guid: crypto.randomUUID().replaceAll("-", "").toUpperCase(),
          songmid: [platformId],
          songtype: [0],
          uin: "0",
          loginflag: 0,
          platform: "20",
        },
      },
    });
    const { req_0 } = await fetchJSON<{
      req_0: {
        code: number;
        data: { midurlinfo: { purl: string }[]; sip: string[] };
      };
    }>(`https://u.y.qq.com/cgi-bin/musicu.fcg?format=json&data=${encodeURIComponent(reqData)}`);
    if (req_0?.code !== 0) throw new Error("QQ Music URL unavailable");
    const info = req_0.data?.midurlinfo?.[0];
    const host = req_0.data?.sip?.[0];
    return info?.purl && host ? host + info.purl : "";
  },

  async getLyrics(platformId) {
    if (!platformId || platformId === "0") return [];
    const data = await fetchJSON<{ lyric?: string; trans?: string }>(
      `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${platformId}&format=json&g_tk=5381`
    );
    return parseLRC(
      Buffer.from(data.lyric || "", "base64").toString("utf-8"),
      Buffer.from(data.trans || "", "base64").toString("utf-8")
    );
  },
};
