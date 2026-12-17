import { cachedRequest } from "@/lib/server-cache";
import { logError } from "@/lib/logger";

export function musicError(error: string, status = 400) {
  return Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
}

/** 缓存有效数据而非 Response，避免并发读取同一个响应流。 */
export async function musicResponse<T>(
  key: string,
  ttlSeconds: number,
  load: () => Promise<T>,
  { fresh, cacheable = () => true, browserCache = true }: {
    fresh?: boolean;
    cacheable?: (data: T) => boolean;
    browserCache?: boolean;
  } = {}
) {
  try {
    const data = await cachedRequest(key, ttlSeconds * 1000, load, { fresh, cacheable });
    const control = browserCache && cacheable(data) ? `private, max-age=${ttlSeconds}` : "no-store";
    return Response.json(data, { headers: { "Cache-Control": control } });
  } catch (error) {
    logError(`[music-api] ${key.split("?")[0]}`, error);
    if (error instanceof Error && error.name === "TimeoutError") {
      return musicError("音乐平台响应超时，请稍后重试", 504);
    }
    return musicError("音乐平台暂时不可用，请稍后重试", 502);
  }
}
