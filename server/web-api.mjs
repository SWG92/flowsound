/**
 * FlowSound Web 产品线变体服务端中间件（零第三方依赖，挂载于 Vite dev / preview）：
 * 与桌面端 Rust 后端遵循完全相同的 API 契约，使网页端（localhost:3000 / 1420）
 * 可独立访问发现榜单、多平台搜索、乐评、歌词自动校准与音频流代理。
 */

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

function cleanHttps(u = "") {
  return u.startsWith("http://") ? "https://" + u.slice(7) : u;
}

function sendJson(res, status, data) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(data));
}

function parseLrcServer(lrc = "", tlrc = "") {
  const offsetMatch = lrc.match(/\[offset:\s*([+-]?\d+)\s*\]/i);
  const offsetSec = offsetMatch
    ? Math.max(-15, Math.min(15, Number(offsetMatch[1]) / 1000))
    : 0;

  const transMap = new Map();
  for (const line of tlrc.split("\n")) {
    const stamps = [...line.matchAll(/\[(\d{2}):(\d{2})\.(\d{2,3})\]/g)];
    const text = line.replace(/\[(\d{2}):(\d{2})\.(\d{2,3})\]/g, "").trim();
    if (!stamps.length || !text) continue;
    for (const m of stamps) {
      const t = Number(m[1]) * 60 + Number(m[2]) + Number(m[3]) / (m[3].length === 3 ? 1000 : 100);
      transMap.set(Math.round(t * 100), text);
    }
  }

  const out = [];
  for (const line of lrc.split("\n")) {
    const stamps = [...line.matchAll(/\[(\d{2}):(\d{2})\.(\d{2,3})\]/g)];
    if (!stamps.length) continue;
    const text = line.replace(/\[(\d{2}):(\d{2})\.(\d{2,3})\]/g, "").replace(/<\d{2}:\d{2}\.\d{2,3}>/g, "").trim();
    if (!text || text === "//") continue;
    for (const m of stamps) {
      const rawT = Number(m[1]) * 60 + Number(m[2]) + Number(m[3]) / (m[3].length === 3 ? 1000 : 100);
      const key = Math.round(rawT * 100);
      let transText;
      if (transMap.has(key)) transText = transMap.get(key);
      else {
        for (const [k, v] of transMap) {
          if (Math.abs(k - key) <= 50) { transText = v; break; }
        }
      }
      out.push({ time: Math.max(0, rawT - offsetSec), text, ...(transText ? { transText } : {}) });
    }
  }
  return out.sort((a, b) => a.time - b.time);
}

function parseYrcServer(yrc = "", tlrc = "") {
  const transMap = new Map();
  for (const line of tlrc.split("\n")) {
    const stamps = [...line.matchAll(/\[(\d{2}):(\d{2})\.(\d{2,3})\]/g)];
    const text = line.replace(/\[(\d{2}):(\d{2})\.(\d{2,3})\]/g, "").trim();
    if (!stamps.length || !text) continue;
    for (const m of stamps) {
      const t = Number(m[1]) * 60 + Number(m[2]) + Number(m[3]) / (m[3].length === 3 ? 1000 : 100);
      transMap.set(Math.round(t * 100), text);
    }
  }
  const out = [];
  for (const raw of yrc.split("\n")) {
    const line = raw.trim();
    const hm = line.match(/^\[(\d+),(\d+)\](.*)$/);
    if (!hm) continue;
    const lineStart = Number(hm[1]);
    const lineDur = Number(hm[2]);
    const body = hm[3];
    const syllables = [];
    let full = "";
    for (const m of body.matchAll(/\((\d+),(\d+),\d+\)([^(]+)/g)) {
      const sMs = Number(m[1]);
      const dMs = Number(m[2]);
      const seg = m[3];
      if (!seg) continue;
      const absMs = sMs + 5 >= lineStart ? sMs : lineStart + sMs;
      syllables.push({ time: Math.max(0, absMs / 1000), duration: Math.max(0.01, dMs / 1000), text: seg });
      full += seg;
    }
    const text = full.trim();
    if (!text || text === "//") continue;
    const sec = Math.max(0, lineStart / 1000);
    const key = Math.round(sec * 100);
    let transText;
    if (transMap.has(key)) transText = transMap.get(key);
    else {
      for (const [k, v] of transMap) {
        if (Math.abs(k - key) <= 55) { transText = v; break; }
      }
    }
    out.push({
      time: sec,
      endTime: Math.max(sec, (lineStart + Math.max(0, lineDur)) / 1000),
      text,
      ...(transText ? { transText } : {}),
      ...(syllables.length ? { syllables } : {}),
    });
  }
  return out.sort((a, b) => a.time - b.time);
}

function mapNeteaseTrack(v) {
  if (!v?.id || !v?.name) return null;
  const al = v.al || v.album || {};
  return {
    id: v.id,
    name: v.name,
    artists: (v.ar || v.artists || []).map((a) => ({ id: a.id || 0, name: a.name || "" })),
    album: { id: al.id || 0, name: al.name || "", picUrl: cleanHttps(al.picUrl || "") },
    duration: v.dt || v.duration || 0,
    fee: 0,
    platform: "netease",
    platformId: String(v.id),
  };
}

async function fetchJson(url, headers = {}) {
  const r = await fetch(url, {
    headers: { "User-Agent": UA, ...headers },
    signal: AbortSignal.timeout(6000),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

async function filterPlayableNetease(tracks) {
  if (!tracks.length) return tracks;
  const ids = tracks.slice(0, 200).map((s) => s.id).join(",");
  try {
    const u = await fetchJson(
      `https://music.163.com/api/song/enhance/player/url?ids=[${ids}]&br=128000`,
      { Referer: "https://music.163.com/" }
    );
    const arr = u?.data || [];
    if (!arr.length) return tracks;
    const okSet = new Set();
    for (const item of arr) {
      if (item?.url && !item.freeTrialInfo) okSet.add(item.id);
    }
    return tracks.filter((s) => okSet.has(s.id));
  } catch {
    return tracks;
  }
}

export async function handleWebApiRequest(req, res) {
  const method = String(req.method || "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    return sendJson(res, 405, { error: "Method not allowed" });
  }
  const rawUrl = req.url || "";
  const parsed = new URL(rawUrl, "http://127.0.0.1");
  try {
    const fn = parsed.searchParams.get("fn") || "";
    if (parsed.pathname === "/api/music/comments" || fn === "comments") {
      const id = parsed.searchParams.get("id") || "";
      if (!/^\d{1,16}$/.test(id)) return sendJson(res, 200, { hotComments: [], comments: [] });
      const data = await fetchJson(
        `https://music.163.com/api/v1/resource/comments/R_SO_4_${id}?limit=30&offset=0`,
        { Referer: "https://music.163.com/" }
      );
      return sendJson(res, 200, {
        hotComments: data?.hotComments || [],
        comments: data?.comments || [],
      });
    }

    if (fn === "playlist/detail") {
      const id = parsed.searchParams.get("id") || "";
      if (!/^\d{1,16}$/.test(id)) return sendJson(res, 400, { error: "Invalid playlist id" });
      const data = await fetchJson(
        `https://music.163.com/api/v6/playlist/detail?id=${id}&n=200`,
        { Referer: "https://music.163.com/" }
      );
      const raw = (data?.playlist?.tracks || [])
        .filter((v) => v && v.fee !== 1 && v.fee !== 4)
        .map(mapNeteaseTrack)
        .filter(Boolean);
      const tracks = await filterPlayableNetease(raw);
      return sendJson(res, 200, { playlist: { name: data?.playlist?.name || "", tracks } });
    }

    if (fn === "suggest") {
      const kw = parsed.searchParams.get("keywords") || "";
      const data = await fetchJson(
        `https://music.163.com/api/search/suggest/web?s=${encodeURIComponent(kw)}`,
        { Referer: "https://music.163.com/" }
      );
      const r = data?.result || {};
      return sendJson(res, 200, {
        artists: (r.artists || []).slice(0, 4).map((a) => ({ id: a.id, name: a.name })),
        songs: (r.songs || []).slice(0, 6).map((s) => ({
          name: s.name,
          artist: (s.artists || []).map((a) => a.name).join(" / "),
        })),
      });
    }

    if (fn === "search") {
      const platform = parsed.searchParams.get("platform") || "netease";
      const kw = parsed.searchParams.get("keywords") || "";
      const limit = Math.min(30, Number(parsed.searchParams.get("limit") || 25));
      const offset = Math.max(0, Number(parsed.searchParams.get("offset") || 0));
      if (platform === "netease") {
        const data = await fetchJson(
          `https://music.163.com/api/cloudsearch/pc?s=${encodeURIComponent(kw)}&type=1&offset=${offset}&limit=${limit}`,
          { Referer: "https://music.163.com/" }
        );
        const raw = (data?.result?.songs || [])
          .filter((v) => v && v.fee !== 1 && v.fee !== 4)
          .map(mapNeteaseTrack)
          .filter(Boolean);
        const songs = await filterPlayableNetease(raw);
        const total = data?.result?.songCount || songs.length;
        return sendJson(res, 200, { songs, total, hasMore: offset + limit < total });
      }
      if (platform === "kugou") {
        const page = Math.floor(offset / limit) + 1;
        const data = await fetchJson(
          `https://mobiles.kugou.com/api/v3/search/song?format=json&keyword=${encodeURIComponent(kw)}&page=${page}&pagesize=${limit}&showtype=1`,
          { Referer: "https://m.kugou.com/" }
        );
        const songs = (data?.data?.info || [])
          .filter((item) => item && item.pay_type !== 3 && (item.privilege || 0) < 8)
          .map((item) => ({
            id: parseInt(String(item.hash || "0").slice(0, 8), 16) || 0,
            name: item.songname || "",
            artists: String(item.singername || "").split(/[、,，/／&]/).map((s) => s.trim()).filter(Boolean).map((name) => ({ id: 0, name })),
            album: {
              id: 0,
              name: item.album_name || "",
              picUrl: cleanHttps(String(item?.trans_param?.union_cover || "").replace("{size}", "400")),
            },
            duration: (item.duration || 0) * 1000,
            fee: 0,
            platform: "kugou",
            platformId: item.hash,
          }));
        return sendJson(res, 200, { songs, total: data?.data?.total || songs.length, hasMore: false });
      }
      return sendJson(res, 200, { songs: [], total: 0, hasMore: false });
    }

    if (fn === "song/url") {
      const platform = parsed.searchParams.get("platform") || "netease";
      const id = parsed.searchParams.get("id") || "";
      const brRaw = parsed.searchParams.get("br") || "320000";
      const br = /^\d{5,7}$/.test(brRaw) ? brRaw : "320000";
      if (platform === "kugou") {
        if (!/^[a-fA-F0-9]{16,64}$/.test(id)) return sendJson(res, 400, { error: "Invalid hash" });
        const data = await fetchJson(
          `https://m.kugou.com/app/i/getSongInfo.php?hash=${id}&cmd=playInfo`,
          { Referer: "https://m.kugou.com/" }
        );
        return sendJson(res, 200, { data: [{ url: cleanHttps(data?.url || "") }] });
      }
      if (!/^\d{1,16}$/.test(id)) return sendJson(res, 400, { error: "Invalid song id" });
      const fetchNe = async (rate) => {
        const d = await fetchJson(
          `https://music.163.com/api/song/enhance/player/url?ids=[${id}]&br=${rate}`,
          { Referer: "https://music.163.com/" }
        );
        const it = d?.data?.[0];
        if (!it || it.freeTrialInfo) return { url: "", fee: it?.fee };
        return { url: cleanHttps(it.url || ""), fee: it?.fee };
      };
      let hit = await fetchNe(br);
      if (!hit.url && br !== "128000" && (hit.fee === 8 || hit.fee === 0)) {
        hit = await fetchNe("128000");
      }
      return sendJson(res, 200, { data: [{ url: hit.url }] });
    }

    if (fn === "lyric") {
      const platform = parsed.searchParams.get("platform") || "netease";
      const id = parsed.searchParams.get("id") || "";
      if (platform === "netease") {
        if (!/^\d{1,16}$/.test(id)) return sendJson(res, 200, []);
        const data = await fetchJson(
          `https://music.163.com/api/song/lyric?lv=1&tv=-1&yv=1&id=${id}`,
          { Referer: "https://music.163.com/" }
        );
        const yrcRaw = data?.yrc?.lyric || "";
        const tlrcRaw = data?.tlyric?.lyric || "";
        if (yrcRaw.trim()) {
          const parsedYrc = parseYrcServer(yrcRaw, tlrcRaw);
          if (parsedYrc.length) return sendJson(res, 200, parsedYrc);
        }
        return sendJson(res, 200, parseLrcServer(data?.lrc?.lyric || "", tlrcRaw));
      }
      return sendJson(res, 200, []);
    }

    return sendJson(res, 404, { error: "Unknown endpoint" });
  } catch (e) {
    return sendJson(res, 502, { error: String(e) });
  }
}

export function flowsoundWebApiPlugin() {
  const handler = async (req, res, next) => {
    const rawUrl = req.url || "";
    if (!rawUrl.startsWith("/api/music")) return next();
    return handleWebApiRequest(req, res);
  };

  return {
    name: "flowsound-web-api",
    configureServer(server) {
      server.middlewares.use(handler);
    },
    configurePreviewServer(server) {
      server.middlewares.use(handler);
    },
  };
}
