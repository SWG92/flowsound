import test from "node:test";
import assert from "node:assert/strict";
import { handleWebApiRequest } from "../../server/web-api.mjs";

async function callApi(url) {
  const started = performance.now();
  let statusCode = 200;
  let body = "";
  const res = {
    set statusCode(v) { statusCode = v; },
    get statusCode() { return statusCode; },
    setHeader() {},
    end(chunk) { body += chunk ? String(chunk) : ""; },
  };
  await handleWebApiRequest({ method: "GET", url }, res);
  const elapsedMs = Math.round(performance.now() - started);
  let json = null;
  try { json = body ? JSON.parse(body) : null; } catch { /* non-json */ }
  return { statusCode, elapsedMs, json };
}

test("真实音源在线冒烟与耗时基准（热歌榜 + 多平台搜索 + 直链解析）", async () => {
  const report = [];

  const chart = await callApi("/api/music?fn=playlist/detail&id=3778678");
  const chartTracks = chart.json?.playlist?.tracks ?? [];
  report.push({
    probe: "playlist/hot",
    status: chart.statusCode,
    ms: chart.elapsedMs,
    count: chartTracks.length,
    sample: chartTracks[0]?.name || "-",
  });

  const kw = encodeURIComponent("周杰伦 晴天");
  for (const platform of ["netease", "kugou", "qq", "bilibili"]) {
    const r = await callApi(`/api/music?fn=search&platform=${platform}&keywords=${kw}&limit=5&offset=0`);
    const songs = r.json?.songs ?? [];
    let urlOk = false;
    let urlMs = 0;
    let urlSource = "-";
    if (songs[0]) {
      const s = songs[0];
      const artist = encodeURIComponent((s.artists || []).map((a) => a.name).join(" / "));
      const name = encodeURIComponent(s.name || "");
      const id = encodeURIComponent(s.platformId || String(s.id));
      const u = await callApi(
        `/api/music?fn=song/url&platform=${platform}&id=${id}&br=320000&name=${name}&artist=${artist}&duration=${s.duration || 0}`
      );
      urlMs = u.elapsedMs;
      urlOk = !!(u.json?.data?.[0]?.url);
      urlSource = u.json?.source || platform;
    }
    report.push({
      probe: `search+${platform}`,
      status: r.statusCode,
      ms: r.elapsedMs,
      count: songs.length,
      urlOk,
      urlMs,
      urlSource,
    });
  }

  console.table(report);
  const totalSearchHits = report
    .filter((r) => r.probe.startsWith("search+"))
    .reduce((sum, r) => sum + (r.count || 0), 0);
  const anyPlayableUrl = report.some((r) => r.urlOk);
  assert.ok(totalSearchHits > 0, "至少应有一个真实平台返回搜索结果");
  assert.ok(anyPlayableUrl, "至少应有一个真实平台返回可播音频直链");
});
