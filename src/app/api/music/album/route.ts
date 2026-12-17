import type { NextRequest } from "next/server";
import { NETEASE_BASE } from "@/lib/constants";
import { fetchNetease, normalizeTrack, type NeteaseTrack } from "@/lib/platforms/netease";
import { slimSongs } from "@/lib/song-slim";
import { numParam } from "@/lib/validate";
import { musicError, musicResponse } from "../response";

export async function GET(request: NextRequest) {
  const id = numParam(request.nextUrl.searchParams.get("id"), "");
  if (!id) return musicError("Missing or invalid id");

  return musicResponse(`album?id=${id}`, 1800, async () => {
    const data = await fetchNetease<{ album: unknown; songs: NeteaseTrack[] }>(
      `${NETEASE_BASE}/api/v1/album/${id}`
    );
    if (!data.album || !Array.isArray(data.songs)) throw new Error("Invalid album response");
    return { ...data, songs: slimSongs(data.songs.map(normalizeTrack)) };
  });
}
