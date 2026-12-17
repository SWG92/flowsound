import type { PlatformAdapter } from "./types";
import type { Song } from "@/lib/types";
import { parseLRC } from "@/lib/parse-lrc";
import { NETEASE_API, NETEASE_BASE, NETEASE_HEADERS, FETCH_TIMEOUT } from "@/lib/constants";

// 所有请求只用公开数据。错误状态即便被上游包装在 HTTP 200 中也不能作为空列表缓存。
export async function fetchNetease<T>(url: string, signal = AbortSignal.timeout(FETCH_TIMEOUT)): Promise<T> {
  const response = await fetch(url, { headers: NETEASE_HEADERS, signal });
  if (!response.ok) throw new Error(`NetEase HTTP ${response.status}`);
  const data = await response.json();
  if (data?.code !== 200) throw new Error(`NetEase code ${data?.code}`);
  return data;
}

type Privilege = { id: number; pl?: number; st?: number };
export type NeteaseTrack = {
  id: number;
  name: string;
  ar: Song["artists"];
  al: Song["album"];
  dt: number;
  fee?: number;
  privilege?: Privilege;
};

function playable(fee?: number, privilege?: Privilege) {
  return fee !== 1 && fee !== 4 && privilege?.pl !== 0 && (privilege?.st ?? 0) >= 0;
}

// cloudsearch 与 v6 歌单返回短字段，同时带封面、MV 和音质，无需逐歌请求详情。
export function normalizeTrack(track: NeteaseTrack): Song {
  return {
    ...track,
    artists: track.ar,
    album: track.al,
    duration: track.dt,
    platform: "netease",
    platformId: String(track.id),
  };
}

export const neteaseAdapter: PlatformAdapter = {
  async search(keywords, page, limit, signal) {
    const query = new URLSearchParams({
      s: keywords,
      type: "1",
      offset: String((page - 1) * limit),
      limit: String(limit),
    });
    const { result } = await fetchNetease<{
      result: { songs?: NeteaseTrack[]; songCount: number };
    }>(`${NETEASE_API.search}?${query}`, signal);
    if (!Number.isSafeInteger(result?.songCount) || (result.songCount && !Array.isArray(result.songs))) {
      throw new Error("Invalid NetEase search response");
    }
    const songs = (result.songs ?? [])
      .filter((track) => playable(track.fee, track.privilege))
      .map(normalizeTrack);
    return { songs, total: result.songCount, hasMore: page * limit < result.songCount };
  },

  async getSongUrl(songId, br = "320000") {
    const { data } = await fetchNetease<{ data: { url?: string; freeTrialInfo?: unknown }[] }>(
      `${NETEASE_API.songUrl}?ids=[${songId}]&br=${br}`,
      AbortSignal.timeout(6000)
    );
    const item = data?.[0];
    return item?.freeTrialInfo ? "" : item?.url || "";
  },

  async getLyrics(songId) {
    const data = await fetchNetease<{
      lrc?: { lyric: string };
      tlyric?: { lyric: string };
    }>(`${NETEASE_API.lyric}?lv=1&tv=-1&id=${songId}`);
    return parseLRC(data.lrc?.lyric || "", data.tlyric?.lyric);
  },

  async getPlaylistDetail(listId) {
    // 榜单一般一次取全。部分普通歌单匿名只返回前 10 首，按 ID 补齐缺失项。
    const deadline = AbortSignal.timeout(FETCH_TIMEOUT);
    const { playlist, privileges } = await fetchNetease<{
      playlist: { trackIds?: { id: number }[]; tracks?: NeteaseTrack[] };
      privileges?: Privilege[];
    }>(`${NETEASE_BASE}/api/v6/playlist/detail?id=${listId}&n=1000`, deadline);
    if (!playlist || (!Array.isArray(playlist.trackIds) && !Array.isArray(playlist.tracks))) {
      throw new Error("Invalid NetEase playlist response");
    }

    const available = playlist.tracks || [];
    const ids = (playlist.trackIds?.length ? playlist.trackIds : available)
      .map((item) => item.id)
      .filter((id) => Number.isSafeInteger(id) && id > 0);
    const byId = new Map(available.map((track) => [track.id, normalizeTrack(track)]));
    const rights = new Map(privileges?.map((item) => [item.id, item]));
    const missing = ids.filter((id) => !byId.has(id));

    // 最多两批并发，整个歌单共用超时预算，避免大歌单每批再等十秒。
    let failure: unknown;
    async function fill(start: number) {
      for (let index = start; index < missing.length; index += 100) {
        const batch = missing.slice(index, index + 50);
        try {
          const { songs } = await fetchNetease<{ songs: Song[] }>(
            `${NETEASE_BASE}/api/song/detail?ids=[${batch.join(",")}]`,
            deadline
          );
          for (const song of songs) byId.set(song.id, song);
        } catch (error) {
          failure = error;
          if (deadline.aborted) break;
        }
      }
    }
    await Promise.all([fill(0), fill(50)]);
    const tracks = ids.map((id) => byId.get(id)).filter((track): track is Song =>
      !!track && playable(track.fee, rights.get(track.id))
    );
    if (failure && !tracks.length) throw failure;
    return { tracks, partial: !!failure };
  },
};
