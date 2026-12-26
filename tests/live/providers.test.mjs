import test from "node:test";
import assert from "node:assert/strict";
import { handleWebApiRequest } from "../../server/web-api.mjs";

const PLATFORMS = ["netease", "migu", "kugou", "kuwo", "qq", "bilibili"];
const QUERIES = [
  "晴天 周杰伦",
  "孤勇者 陈奕迅",
  "起风了 买辣椒也用券",
  "跳楼机",
];
const CHARTS = [
  { key: "playlist/hot", id: "3778678", minTracks: 10 },
  { key: "playlist/rising", id: "19723756", minTracks: 1 },
  { key: "playlist/douyin", id: "2250011882", minTracks: 20 },
];

async function callApi(url, { method = "GET", headers = {} } = {}) {
  const started = performance.now();
  let statusCode = 200;
  let body = "";
  const resHeaders = {};
  const res = {
    headersSent: false,
    set statusCode(v) { statusCode = v; },
    get statusCode() { return statusCode; },
    setHeader(k, v) { resHeaders[String(k).toLowerCase()] = v; },
    end(chunk) {
      res.headersSent = true;
      if (chunk) body += String(chunk);
    },
  };
  await handleWebApiRequest({ method, url, headers }, res);
  const elapsedMs = Math.round(performance.now() - started);
  let json = null;
  if (method !== "HEAD") {
    try { json = body ? JSON.parse(body) : null; } catch { /* non-json */ }
  }
  return { statusCode, elapsedMs, json, headers: resHeaders };
}

async function probeStream(resolvedUrl) {
  if (!resolvedUrl) return { ok: false, status: 0, ms: 0 };
  const started = performance.now();
  try {
    if (resolvedUrl.startsWith("/api/music")) {
      const r = await callApi(resolvedUrl, {
        method: "HEAD",
        headers: { range: "bytes=0-511" },
      });
      return {
        ok: r.statusCode === 200 || r.statusCode === 206,
        status: r.statusCode,
        ms: r.elapsedMs,
      };
    }
    if (/^https?:\/\//i.test(resolvedUrl)) {
      const r = await fetch(resolvedUrl, {
        headers: { Range: "bytes=0-511" },
        signal: AbortSignal.timeout(6000),
      });
      await r.body?.cancel().catch(() => {});
      return {
        ok: r.ok || r.status === 206,
        status: r.status,
        ms: Math.round(performance.now() - started),
      };
    }
    return { ok: false, status: 0, ms: Math.round(performance.now() - started) };
  } catch {
    return { ok: false, status: 0, ms: Math.round(performance.now() - started) };
  }
}

function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx]);
}

function fmtPct(num, den) {
  if (!den) return "0.0%";
  return `${((num / den) * 100).toFixed(1)}%`;
}

async function probePlatformQuery(platform, query) {
  const kw = encodeURIComponent(query);
  const searchRes = await callApi(
    `/api/music?fn=search&platform=${platform}&keywords=${kw}&limit=5&offset=0`
  );
  const songs = searchRes.json?.songs ?? [];
  const top = songs[0];

  let resolveMs = 0;
  let url = "";
  let source = "-";
  let hitType = "miss";
  let stream = { ok: false, status: 0, ms: 0 };

  if (top) {
    const artist = encodeURIComponent((top.artists || []).map((a) => a.name).join(" / "));
    const name = encodeURIComponent(top.name || "");
    const id = encodeURIComponent(top.platformId || String(top.id));
    const urlRes = await callApi(
      `/api/music?fn=song/url&platform=${platform}&id=${id}&br=320000&name=${name}&artist=${artist}&duration=${top.duration || 0}`
    );
    resolveMs = urlRes.elapsedMs;
    url = urlRes.json?.data?.[0]?.url || "";
    source = urlRes.json?.source || platform;

    if (url) {
      hitType = source === platform ? "direct" : "fallback";
      stream = await probeStream(url);
    }
  }

  return {
    platform,
    query,
    searchStatus: searchRes.statusCode,
    searchHits: songs.length,
    searchMs: searchRes.elapsedMs,
    resolveMs,
    playable: Boolean(url),
    directHit: hitType === "direct",
    fallbackHit: hitType === "fallback",
    hitType,
    source: url ? source : "-",
    streamOk: stream.ok,
    streamStatus: stream.status,
    streamMs: stream.ms,
  };
}

async function runWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let nextIdx = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (nextIdx < items.length) {
      const i = nextIdx++;
      results[i] = await worker(items[i], i);
    }
  });
  await Promise.all(runners);
  return results;
}

test("真实音源在线基准与可用性验收（热歌/飙升榜 + 四平台多曲直出/兜底 + 流可达性）", async () => {
  const suiteStarted = performance.now();

  // 1) 热歌榜 & 飙升榜并发探测
  const chartResults = await Promise.all(
    CHARTS.map(async (c) => {
      const res = await callApi(`/api/music?fn=playlist/detail&id=${c.id}`);
      const tracks = res.json?.playlist?.tracks ?? [];
      return {
        probe: c.key,
        id: c.id,
        status: res.statusCode,
        ms: res.elapsedMs,
        tracks: tracks.length,
        sample: tracks[0]?.name || "-",
        minTracks: c.minTracks,
      };
    })
  );

  // 2) 六平台多关键词探测（平台间并发、单平台内顺序执行以避免上游限流）
  const perPlatformResults = await runWithConcurrency(PLATFORMS, 6, async (platform) => {
    const rows = [];
    for (const query of QUERIES) {
      rows.push(await probePlatformQuery(platform, query));
    }
    return rows;
  });
  const probes = perPlatformResults.flat();

  // 3) 汇总各平台与全局指标
  const summaryRows = PLATFORMS.map((platform) => {
    const rows = probes.filter((p) => p.platform === platform);
    const total = rows.length;
    const searchHits = rows.reduce((s, r) => s + r.searchHits, 0);
    const matchedQueries = rows.filter((r) => r.searchHits > 0).length;
    const directCount = rows.filter((r) => r.directHit).length;
    const fallbackCount = rows.filter((r) => r.fallbackHit).length;
    const playableCount = rows.filter((r) => r.playable).length;
    const streamOkCount = rows.filter((r) => r.streamOk).length;
    const searchLatencies = rows.map((r) => r.searchMs);
    const resolveLatencies = rows.filter((r) => r.searchHits > 0).map((r) => r.resolveMs);

    return {
      platform,
      searchHits,
      matchedQueries: `${matchedQueries}/${total}`,
      directRate: fmtPct(directCount, total),
      fallbackRate: fmtPct(fallbackCount, total),
      playableRate: fmtPct(playableCount, total),
      streamOkRate: fmtPct(streamOkCount, playableCount),
      searchP50Ms: percentile(searchLatencies, 50),
      searchP95Ms: percentile(searchLatencies, 95),
      resolveP50Ms: percentile(resolveLatencies, 50),
      resolveP95Ms: percentile(resolveLatencies, 95),
    };
  });

  const totalProbes = probes.length;
  const totalSearchHits = probes.reduce((s, r) => s + r.searchHits, 0);
  const totalMatchedQueries = probes.filter((r) => r.searchHits > 0).length;
  const totalDirect = probes.filter((r) => r.directHit).length;
  const totalFallback = probes.filter((r) => r.fallbackHit).length;
  const totalPlayable = probes.filter((r) => r.playable).length;
  const totalStreamOk = probes.filter((r) => r.streamOk).length;
  const allSearchMs = probes.map((r) => r.searchMs);
  const allResolveMs = probes.filter((r) => r.searchHits > 0).map((r) => r.resolveMs);

  summaryRows.push({
    platform: "OVERALL",
    searchHits: totalSearchHits,
    matchedQueries: `${totalMatchedQueries}/${totalProbes}`,
    directRate: fmtPct(totalDirect, totalProbes),
    fallbackRate: fmtPct(totalFallback, totalProbes),
    playableRate: fmtPct(totalPlayable, totalProbes),
    streamOkRate: fmtPct(totalStreamOk, totalPlayable),
    searchP50Ms: percentile(allSearchMs, 50),
    searchP95Ms: percentile(allSearchMs, 95),
    resolveP50Ms: percentile(allResolveMs, 50),
    resolveP95Ms: percentile(allResolveMs, 95),
  });

  console.log("\n[Live Benchmark] Charts:");
  console.table(
    chartResults.map(({ probe, status, ms, tracks, sample }) => ({
      probe,
      status,
      ms,
      tracks,
      sample,
    }))
  );

  console.log("[Live Benchmark] Per-Query Probes:");
  console.table(
    probes.map((p) => ({
      platform: p.platform,
      query: p.query,
      hits: p.searchHits,
      searchMs: p.searchMs,
      hitType: p.hitType,
      source: p.source,
      resolveMs: p.resolveMs,
      streamOk: p.streamOk,
      streamStatus: p.streamStatus,
      streamMs: p.streamMs,
    }))
  );

  console.log("[Live Benchmark] Platform Summary:");
  console.table(summaryRows);
  console.log(
    `[Live Benchmark] Total elapsed: ${Math.round(performance.now() - suiteStarted)} ms`
  );

  // 4) 严格断言验收
  const hotChart = chartResults.find((c) => c.probe === "playlist/hot");
  const risingChart = chartResults.find((c) => c.probe === "playlist/rising");
  const douyinChart = chartResults.find((c) => c.probe === "playlist/douyin");
  assert.ok(
    hotChart && hotChart.status === 200 && hotChart.tracks >= 10,
    `热歌榜应返回 >= 10 首可播歌曲，实际为 ${hotChart?.tracks ?? 0}（HTTP ${hotChart?.status ?? 0}）`
  );
  assert.ok(
    risingChart && risingChart.status === 200 && risingChart.tracks > 0,
    `飙升榜应返回非空可播歌曲，实际为 ${risingChart?.tracks ?? 0}（HTTP ${risingChart?.status ?? 0}）`
  );
  assert.ok(
    douyinChart && douyinChart.status === 200 && douyinChart.tracks >= 20,
    `抖音热歌榜应返回 >= 20 首歌曲，实际为 ${douyinChart?.tracks ?? 0}（HTTP ${douyinChart?.status ?? 0}）`
  );

  const platformsWithSearchHits = PLATFORMS.filter((platform) =>
    probes.some((p) => p.platform === platform && p.searchHits > 0)
  );
  assert.ok(
    platformsWithSearchHits.length >= 5,
    `至少应有 5/6 个平台返回搜索结果，实际命中平台: ${platformsWithSearchHits.join(", ") || "无"}`
  );

  const overallPlayableRate = totalProbes ? totalPlayable / totalProbes : 0;
  assert.ok(
    overallPlayableRate >= 0.6,
    `综合可播解析率应 >= 60%，实际为 ${(overallPlayableRate * 100).toFixed(1)}% (${totalPlayable}/${totalProbes})`
  );

  const reachableSources = new Set(
    probes.filter((p) => p.streamOk && p.source !== "-").map((p) => p.source)
  );
  assert.ok(
    reachableSources.size >= 3,
    `至少应有 3 个不同音源通过真实音频流可达性探测，实际通过音源: ${[...reachableSources].join(", ") || "无"}`
  );
});
