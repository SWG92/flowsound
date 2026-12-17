import type { NextRequest } from "next/server";
import { getAdapter } from "@/lib/platforms";
import { fetchNetease } from "@/lib/platforms/netease";
import { AUDIO_QUALITY, NETEASE_BASE } from "@/lib/constants";
import { serverCacheKey } from "@/lib/server-cache";
import { slimSongs } from "@/lib/song-slim";
import { numParam, alnumParam } from "@/lib/validate";
import { musicError, musicResponse } from "./response";

const BITRATES = new Set(Object.values(AUDIO_QUALITY).map((quality) => quality.bitrate as string));
const SEARCH_TIMEOUT = 6000;

async function suggest(keywords: string) {
  if (!keywords) return { artists: [], songs: [] };
  const data = await fetchNetease<{
    result: {
      artists?: { name: string; id: number }[];
      songs?: { name: string; artists?: { name: string }[] }[];
    };
  }>(`${NETEASE_BASE}/api/search/suggest/web?s=${encodeURIComponent(keywords)}`, AbortSignal.timeout(3000));
  const result = data.result;
  if (!result || typeof result !== "object") throw new Error("Invalid suggestion response");
  return {
    artists: (result.artists || []).slice(0, 4).map((a) => ({ name: a.name, id: a.id })),
    songs: (result.songs || []).slice(0, 5).map((s) => ({
      name: s.name,
      artist: (s.artists || []).map((x) => x.name).join(" / "),
    })),
  };
}

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  const fn = query.get("fn");
  if (!fn) return musicError("Missing fn");

  // 仅从明确支持的参数构造缓存键。忽略无关参数，避免外部覆盖内部平台或污染缓存。
  const platform = query.get("platform") ?? "netease";
  if (platform !== "netease" && platform !== "qq" && platform !== "kugou") {
    return musicError("Invalid platform");
  }
  const adapter = getAdapter(platform);
  const keywords = (query.get("keywords") || "").trim().slice(0, 100);

  switch (fn) {
    case "suggest":
      return musicResponse(serverCacheKey(fn, { keywords }), 600, () => suggest(keywords));

    case "search": {
      const limit = Math.min(Number(numParam(query.get("limit") ?? "30", "0")), 50);
      const offset = Number(numParam(query.get("offset") ?? "0", "-1"));
      if (!limit || offset < 0 || offset > 1_000_000) return musicError("Invalid pagination");
      const page = Math.floor(offset / limit) + 1;
      const key = serverCacheKey(fn, { platform, keywords, page: String(page), limit: String(limit) });
      return musicResponse(key, 600, async () => {
        if (!keywords) return { songs: [], total: 0, hasMore: false };
        const result = await adapter.search(keywords, page, limit, AbortSignal.timeout(SEARCH_TIMEOUT));
        return { ...result, songs: slimSongs(result.songs) };
      }, { cacheable: (result) => !result.limited });
    }

    case "playlist/detail": {
      const id = numParam(query.get("id"), "");
      if (!id || !adapter.getPlaylistDetail) return musicError("Invalid playlist id or platform");
      const load = adapter.getPlaylistDetail;
      return musicResponse(serverCacheKey(fn, { platform, id }), 1800, async () => {
        const { tracks, partial } = await load(id);
        const items = { tracks: slimSongs(tracks) };
        return { playlist: items, result: items, partial };
      }, { cacheable: (data) => !data.partial });
    }

    case "lyric":
    case "song/url": {
      const rawId = query.get("id") || query.get("platformId");
      const id = platform === "netease" ? numParam(rawId, "") : alnumParam(rawId);
      if (!id) return musicError("Invalid song id");
      if (fn === "lyric") {
        return musicResponse(serverCacheKey(fn, { platform, id }), 1800, () => adapter.getLyrics(id), {
          cacheable: (lyrics) => lyrics.length > 0,
        });
      }

      const br = query.get("br") || "320000";
      if (!BITRATES.has(br)) return musicError("Invalid bitrate");
      const key = serverCacheKey(fn, { platform, id, br });
      return musicResponse(key, 300, async () => {
        let url = await adapter.getSongUrl(id, br);
        // 网易云偶发空地址只重试一次。其他平台通常是明确无播放权限，尽快让客户端换源。
        if (!url && platform === "netease") {
          await new Promise((resolve) => setTimeout(resolve, 250));
          url = await adapter.getSongUrl(id, br);
        }
        if (url && !/^https?:\/\//i.test(url)) throw new Error("Invalid audio URL");
        return { data: [{ url: url.replace(/^http:/i, "https:") }] };
      }, {
        fresh: query.get("fresh") === "1",
        browserCache: false,
        cacheable: (data) => !!data.data[0].url,
      });
    }

    default:
      return musicError("Unknown fn", 404);
  }
}
