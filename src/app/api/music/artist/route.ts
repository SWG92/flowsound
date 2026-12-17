import type { NextRequest } from "next/server";
import { NETEASE_BASE } from "@/lib/constants";
import { fetchNetease } from "@/lib/platforms/netease";
import { slimSongs } from "@/lib/song-slim";
import type { Song } from "@/lib/types";
import { numParam } from "@/lib/validate";
import { musicError, musicResponse } from "../response";

export async function GET(request: NextRequest) {
  const id = numParam(request.nextUrl.searchParams.get("id"), "");
  if (!id) return musicError("Missing or invalid id");

  return musicResponse(`artist?id=${id}`, 1800, async () => {
    const data = await fetchNetease<{ artist: unknown; hotSongs: Song[] }>(
      `${NETEASE_BASE}/api/artist/${id}`
    );
    if (!data.artist || !Array.isArray(data.hotSongs)) throw new Error("Invalid artist response");
    return { ...data, hotSongs: slimSongs(data.hotSongs) };
  });
}
