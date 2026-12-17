// 单服务实例内的 TTL + LRU 缓存。并发首访同一资源时共享一次上游请求。
const MAX_ENTRIES = 300;
const store = new Map<string, { data: unknown; expiresAt: number }>();
const pending = new Map<string, Promise<unknown>>();

export function serverCacheKey(fn: string, params: Record<string, string>): string {
  // 对键、值分别编码，搜索词里的 & 和 = 不能改变其他参数的含义。
  const query = new URLSearchParams(params);
  query.sort();
  return `${fn}?${query}`;
}

export async function cachedRequest<T>(
  key: string,
  ttlMs: number,
  load: () => Promise<T>,
  { fresh = false, cacheable = () => true }: { fresh?: boolean; cacheable?: (value: T) => boolean } = {}
): Promise<T> {
  const entry = store.get(key);
  if (entry) {
    store.delete(key);
    if (!fresh && entry.expiresAt > Date.now()) {
      store.set(key, entry);
      return entry.data as T;
    }
  }

  const active = pending.get(key);
  if (active) return active as Promise<T>;

  // 先登记再执行，连同步抛错的 load 也会走 finally 清理。
  const request = Promise.resolve().then(load).then((data) => {
    if (cacheable(data)) {
      if (store.size >= MAX_ENTRIES) {
        const oldest = store.keys().next().value;
        if (oldest !== undefined) store.delete(oldest);
      }
      store.set(key, { data, expiresAt: Date.now() + ttlMs });
    }
    return data;
  }).finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}
