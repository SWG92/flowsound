import type { NextRequest } from "next/server";
import { NETEASE_API } from "@/lib/constants";
import { fetchNetease } from "@/lib/platforms/netease";
import { numParam } from "@/lib/validate";
import { musicError, musicResponse } from "../response";

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  const id = numParam(query.get("id"), "");
  if (!id) return musicError("Missing or invalid id");
  const limit = Math.max(1, Math.min(Number(numParam(query.get("limit"), "50")), 100));
  const offset = numParam(query.get("offset"), "0");

  return musicResponse(`comments?id=${id}&limit=${limit}&offset=${offset}`, 300, async () => {
    const data = await fetchNetease<{ comments: unknown[] }>(
      `${NETEASE_API.comments(id)}?limit=${limit}&offset=${offset}`
    );
    if (!Array.isArray(data.comments)) throw new Error("Invalid comments response");
    return data;
  });
}
