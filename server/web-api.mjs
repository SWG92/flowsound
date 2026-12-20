/**
 * FlowSound Web 产品线变体服务端中间件（零第三方依赖，挂载于 Vite dev / preview）：
 * 与桌面端 Rust 后端遵循完全相同的 API 契约，使网页端（localhost:3000 / 1420）
 * 可独立访问发现榜单、多平台搜索、乐评、歌词自动校准与音频流代理。
 */

import { Readable } from "node:stream";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const META_PATTERNS = [
  /^网易云音乐特别企划/,
  /^本歌曲来自/,
  /^本歌曲出自/,
  /^纯音乐，请欣赏$/,
  /^纯音乐,请欣赏$/,
];

const CREDIT_ROLE_RE =
  /^(作词|作詞|作曲|填词|填詞|编曲|編曲|制作|製作|监制|監製|混音|母带|母帶|录音|錄音|和声|和聲|和音|配唱|人声|人聲|吉他|贝斯|貝斯|鼓|键盘|鍵盤|钢琴|鋼琴|弦乐|弦樂|管弦|指挥|指揮|萨克斯|小提琴|大提琴|出品|联合出品|策划|宣发|發行|发行|统筹|統籌|封面|文案|企划|企劃|经纪公司|經紀公司|版权|版權|OP|SP|原唱|翻唱|演唱|原曲|改编|改編|Lyrics|Composed|Written|Produced|Arranged|Mixed|Mastered|Programmed|Drums|Bass|Guitar|Piano|Strings|Backing)/i;

function isMetaLine(text = "") {
  const t = text.trim();
  if (!t || t === "//") return true;
  if (META_PATTERNS.some((p) => p.test(t))) return true;
  if (/^(Lyrics|Composed|Written|Produced|Arranged|Mixed|Mastered|Programmed)\s+by\b/i.test(t)) return true;
  return CREDIT_ROLE_RE.test(t) && /[：:]/.test(t);
}

function cleanHttps(u = "") {
  return u.startsWith("http://") ? "https://" + u.slice(7) : u;
}

function hashStrToId(str = "") {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 2_000_000_000 || 1;
}

function stripHtmlTags(s = "") {
  return String(s)
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;/g, "'")
    .trim();
}

function parseBiliDurationMs(dur = "") {
  const parts = String(dur).split(":").map((x) => Number(x.trim()));
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  let secs = 0;
  if (parts.length === 2) secs = parts[0] * 60 + parts[1];
  else if (parts.length === 3) secs = parts[0] * 3600 + parts[1] * 60 + parts[2];
  else if (parts.length === 1) secs = parts[0];
  return Math.max(0, Math.round(secs * 1000));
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
    if (isMetaLine(text)) continue;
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
    if (isMetaLine(text)) continue;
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

async function prioritizePlayableNetease(tracks) {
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
    const ready = [];
    const fallback = [];
    for (const s of tracks) {
      if (okSet.has(s.id)) ready.push(s);
      else fallback.push(s);
    }
    return [...ready, ...fallback];
  } catch {
    return tracks;
  }
}

let biliCookieCache = { value: "", at: 0 };
const BILI_COOKIE_TTL = 15 * 60 * 1000;
const biliAudioCache = new Map();
const BILI_AUDIO_TTL = 10 * 60 * 1000;
const BVID_RE = /^BV[a-zA-Z0-9]{6,20}$/;

async function getBiliCookie() {
  if (biliCookieCache.value && Date.now() - biliCookieCache.at < BILI_COOKIE_TTL) {
    return biliCookieCache.value;
  }
  try {
    const spi = await fetchJson("https://api.bilibili.com/x/frontend/finger/spi", {
      Referer: "https://www.bilibili.com/",
    });
    const b3 = spi?.data?.b_3 || "";
    const b4 = spi?.data?.b_4 || "";
    if (b3) {
      const value = b4 ? `buvid3=${b3}; buvid4=${b4}` : `buvid3=${b3}`;
      biliCookieCache = { value, at: Date.now() };
      return value;
    }
  } catch {
    // ignore
  }
  return "";
}

async function searchBilibili(kw, limit = 20, page = 1) {
  const cookie = await getBiliCookie();
  const headers = {
    Referer: "https://www.bilibili.com/",
    Origin: "https://www.bilibili.com",
    ...(cookie ? { Cookie: cookie } : {}),
  };
  const data = await fetchJson(
    `https://api.bilibili.com/x/web-interface/search/type?search_type=video&keyword=${encodeURIComponent(kw)}&page=${page}&page_size=${Math.min(30, limit)}`,
    headers
  );
  const items = data?.data?.result || [];
  const songs = [];
  for (const v of items) {
    const bvid = v?.bvid || "";
    if (!BVID_RE.test(bvid)) continue;
    const name = stripHtmlTags(v.title || "");
    if (!name) continue;
    const picRaw = String(v.pic || "");
    const picUrl = picRaw.startsWith("//") ? "https:" + picRaw : cleanHttps(picRaw);
    const duration = parseBiliDurationMs(v.duration || "");
    songs.push({
      id: hashStrToId(bvid),
      name,
      artists: [{ id: 0, name: stripHtmlTags(v.author || "B站UP主") }],
      album: { id: 0, name: "B站音频", picUrl },
      duration,
      fee: 0,
      platform: "bilibili",
      platformId: bvid,
    });
  }
  // 单曲时长（30s~11min）排在超长合集前面
  const singles = songs.filter((s) => s.duration >= 30_000 && s.duration <= 660_000);
  const others = songs.filter((s) => s.duration < 30_000 || s.duration > 660_000);
  const sorted = [...singles, ...others];
  return { songs: sorted, total: Number(data?.data?.numResults || sorted.length), hasMore: false };
}

async function resolveBilibiliAudioUrl(bvid) {
  if (!BVID_RE.test(bvid)) return "";
  const hit = biliAudioCache.get(bvid);
  if (hit && Date.now() - hit.at < BILI_AUDIO_TTL) return hit.url;
  const cookie = await getBiliCookie();
  const headers = {
    Referer: "https://www.bilibili.com/",
    Origin: "https://www.bilibili.com",
    ...(cookie ? { Cookie: cookie } : {}),
  };
  let cid = null;
  try {
    const pl = await fetchJson(
      `https://api.bilibili.com/x/player/pagelist?bvid=${encodeURIComponent(bvid)}`,
      headers
    );
    cid = pl?.data?.[0]?.cid || null;
  } catch {
    const view = await fetchJson(
      `https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(bvid)}`,
      headers
    );
    cid = view?.data?.cid || null;
  }
  if (!cid) return "";
  const play = await fetchJson(
    `https://api.bilibili.com/x/player/playurl?bvid=${encodeURIComponent(bvid)}&cid=${cid}&fnval=16&fourk=1`,
    headers
  );
  const audios = play?.data?.dash?.audio || [];
  if (!audios.length) return "";
  audios.sort((a, b) => (b.bandwidth || 0) - (a.bandwidth || 0));
  const best = audios[0];
  const url = best?.baseUrl || best?.base_url || best?.backupUrl?.[0] || "";
  if (!url) return "";
  if (biliAudioCache.size > 160) biliAudioCache.clear();
  biliAudioCache.set(bvid, { url, at: Date.now() });
  return url;
}

async function searchQQ(kw) {
  const sb = await fetchJson(
    `https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg?format=json&key=${encodeURIComponent(kw)}`,
    { Referer: "https://y.qq.com/" }
  );
  const mids = (sb?.data?.song?.itemlist || [])
    .map((x) => String(x?.mid || ""))
    .filter((m) => /^[a-zA-Z0-9]{6,24}$/.test(m))
    .slice(0, 12);
  if (!mids.length) return { songs: [], total: 0, hasMore: false, limited: true };
  const detail = await fetchJson(
    `https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg?format=json&songmid=${mids.join(",")}`,
    { Referer: "https://y.qq.com/" }
  );
  const free = [];
  const catalog = [];
  for (const item of detail?.data || []) {
    const mid = item?.mid || "";
    const name = item?.name || "";
    if (!mid || !name) continue;
    const pay = item?.pay?.pay_play || 0;
    const albumMid = item?.album?.mid || "";
    const song = {
      id: hashStrToId(mid),
      name,
      artists: (item?.singer || []).map((s) => ({ id: 0, name: s.name || "" })).filter((s) => s.name),
      album: {
        id: 0,
        name: item?.album?.name || "",
        picUrl: albumMid ? `https://y.qq.com/music/photo_new/T002R300x300M000${albumMid}.jpg` : "",
      },
      duration: (item?.interval || 0) * 1000,
      fee: 0,
      platform: "qq",
      platformId: mid,
    };
    if (pay === 0) free.push(song);
    else catalog.push(song);
  }
  const songs = [...free, ...catalog];
  return { songs, total: songs.length, hasMore: false, limited: true };
}

function normMatchText(s = "") {
  return String(s)
    .toLowerCase()
    .replace(/\([^)]*\)|（[^）]*）|\[[^\]]*\]|【[^】]*】/g, "")
    .replace(/[^\p{L}\p{N}]/gu, "");
}

async function tryKugouFallbackUrl(name, artist, durationMs) {
  if (!name) return "";
  try {
    const q = `${name} ${artist}`.trim();
    const data = await fetchJson(
      `https://mobiles.kugou.com/api/v3/search/song?format=json&keyword=${encodeURIComponent(q)}&page=1&pagesize=8&showtype=1`,
      { Referer: "https://m.kugou.com/" }
    );
    const tName = normMatchText(name);
    const tArtist = normMatchText(artist.split(/[\/,&、]/)[0] || "");
    const list = (data?.data?.info || [])
      .filter((item) => item?.hash && item.pay_type !== 3 && (item.privilege || 0) < 8)
      .map((item) => {
        const cName = normMatchText(item.songname || "");
        const cArtist = normMatchText(item.singername || "");
        let score = 0;
        if (cName === tName) score += 55;
        else if (cName && tName && (cName.includes(tName) || tName.includes(cName))) score += 35;
        if (tArtist && cArtist && (cArtist.includes(tArtist) || tArtist.includes(cArtist))) score += 35;
        const cDur = (item.duration || 0) * 1000;
        if (durationMs > 0 && cDur > 0 && Math.abs(durationMs - cDur) <= 10_000) score += 10;
        return { score, hash: item.hash };
      })
      .filter((x) => x.score >= 55)
      .sort((a, b) => b.score - a.score);
    for (const cand of list.slice(0, 2)) {
      const info = await fetchJson(
        `https://m.kugou.com/app/i/getSongInfo.php?hash=${cand.hash}&cmd=playInfo`,
        { Referer: "https://m.kugou.com/" }
      );
      if (info?.url) return cleanHttps(info.url);
    }
  } catch {
    // ignore
  }
  return "";
}

async function tryBilibiliFallbackBvid(name, artist, durationMs) {
  if (!name) return "";
  try {
    const q = `${name} ${artist.split(/[\/,&、]/)[0] || ""}`.trim();
    const res = await searchBilibili(q, 10, 1);
    const tName = normMatchText(name);
    const tArtist = normMatchText(artist.split(/[\/,&、]/)[0] || "");
    const tLower = name.toLowerCase();
    const badTags = ["伴奏", "instrumental", "dj", "翻唱", "cover", "合集", "串烧", "0.8x", "降调", "升调", "琴谱", "鼓谱", "指弹", "教程", "讲解", "钢琴谱", "吉他谱"];
    const scored = res.songs
      .filter((s) => s.duration >= 30_000 && s.duration <= 660_000)
      .map((s) => {
        const lower = s.name.toLowerCase();
        const cName = normMatchText(s.name);
        let score = 0;
        if (tName && cName.includes(tName)) score += 50;
        if (tArtist && (cName.includes(tArtist) || normMatchText(s.artists?.[0]?.name || "").includes(tArtist))) score += 25;
        if (durationMs > 0 && s.duration > 0) {
          const diff = Math.abs(durationMs - s.duration);
          if (diff <= 8_000) score += 25;
          else if (diff <= 25_000) score += 12;
          else if (diff > 60_000) score -= 25;
        }
        for (const tag of badTags) {
          if (lower.includes(tag) && !tLower.includes(tag)) score -= 35;
        }
        return { score, bvid: s.platformId };
      })
      .filter((x) => x.score >= 30 && BVID_RE.test(x.bvid))
      .sort((a, b) => b.score - a.score);
    for (const cand of scored.slice(0, 2)) {
      const url = await resolveBilibiliAudioUrl(cand.bvid).catch(() => "");
      if (url) return cand.bvid;
    }
  } catch {
    // ignore
  }
  return "";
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

    if (fn === "stream") {
      const bvid = parsed.searchParams.get("bvid") || "";
      if (!BVID_RE.test(bvid)) {
        res.statusCode = 400;
        return res.end("Invalid bvid");
      }
      const audioUrl = await resolveBilibiliAudioUrl(bvid);
      if (!audioUrl) {
        res.statusCode = 404;
        return res.end("Stream unavailable");
      }
      const headers = {
        "User-Agent": UA,
        Referer: "https://www.bilibili.com/",
        ...(req.headers?.range ? { Range: String(req.headers.range) } : {}),
      };
      const upstream = await fetch(audioUrl, { headers, signal: AbortSignal.timeout(15000) });
      if (!upstream.ok && upstream.status !== 206) {
        res.statusCode = upstream.status || 502;
        return res.end("Upstream error");
      }
      res.statusCode = upstream.status;
      const upstreamType = upstream.headers.get("content-type") || "";
      res.setHeader("Content-Type", upstreamType.startsWith("audio/") ? upstreamType : "audio/mp4");
      res.setHeader("Accept-Ranges", upstream.headers.get("accept-ranges") || "bytes");
      const len = upstream.headers.get("content-length");
      const range = upstream.headers.get("content-range");
      if (len) res.setHeader("Content-Length", len);
      if (range) res.setHeader("Content-Range", range);
      res.setHeader("Cache-Control", "public, max-age=300");
      if (method === "HEAD" || !upstream.body) return res.end();
      Readable.fromWeb(upstream.body).on("error", () => {
        if (!res.headersSent) res.statusCode = 502;
        res.end();
      }).pipe(res);
      return;
    }

    if (fn === "search") {
      const platform = parsed.searchParams.get("platform") || "netease";
      const kw = parsed.searchParams.get("keywords") || "";
      const limit = Math.min(30, Number(parsed.searchParams.get("limit") || 25));
      const offset = Math.max(0, Number(parsed.searchParams.get("offset") || 0));
      const page = Math.floor(offset / limit) + 1;
      if (platform === "netease") {
        const data = await fetchJson(
          `https://music.163.com/api/cloudsearch/pc?s=${encodeURIComponent(kw)}&type=1&offset=${offset}&limit=${limit}`,
          { Referer: "https://music.163.com/" }
        );
        const raw = (data?.result?.songs || []).map(mapNeteaseTrack).filter(Boolean);
        const songs = await prioritizePlayableNetease(raw);
        const total = data?.result?.songCount || songs.length;
        return sendJson(res, 200, { songs, total, hasMore: offset + limit < total });
      }
      if (platform === "kugou") {
        const data = await fetchJson(
          `https://mobiles.kugou.com/api/v3/search/song?format=json&keyword=${encodeURIComponent(kw)}&page=${page}&pagesize=${limit}&showtype=1`,
          { Referer: "https://m.kugou.com/" }
        );
        const free = [];
        const catalog = [];
        for (const item of data?.data?.info || []) {
          if (!item?.hash || !item?.songname) continue;
          const song = {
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
          };
          if (item.pay_type !== 3 && (item.privilege || 0) < 8) free.push(song);
          else catalog.push(song);
        }
        const songs = [...free, ...catalog];
        const total = data?.data?.total || songs.length;
        return sendJson(res, 200, { songs, total, hasMore: page * limit < total });
      }
      if (platform === "qq") {
        return sendJson(res, 200, await searchQQ(kw));
      }
      if (platform === "bilibili") {
        return sendJson(res, 200, await searchBilibili(kw, limit, page));
      }
      return sendJson(res, 200, { songs: [], total: 0, hasMore: false });
    }

    if (fn === "song/url") {
      const platform = parsed.searchParams.get("platform") || "netease";
      const id = parsed.searchParams.get("id") || "";
      const brRaw = parsed.searchParams.get("br") || "320000";
      const br = /^\d{5,7}$/.test(brRaw) ? brRaw : "320000";
      const songName = parsed.searchParams.get("name") || "";
      const songArtist = parsed.searchParams.get("artist") || "";
      const songDur = Number(parsed.searchParams.get("duration") || 0);

      if (platform === "bilibili") {
        if (!BVID_RE.test(id)) return sendJson(res, 400, { error: "Invalid bvid" });
        const url = await resolveBilibiliAudioUrl(id);
        if (!url) return sendJson(res, 200, { data: [{ url: "" }], source: "bilibili" });
        return sendJson(res, 200, {
          data: [{ url: `/api/music?fn=stream&bvid=${encodeURIComponent(id)}` }],
          source: "bilibili",
        });
      }

      if (platform === "kugou") {
        if (!/^[a-fA-F0-9]{16,64}$/.test(id)) return sendJson(res, 400, { error: "Invalid hash" });
        const data = await fetchJson(
          `https://m.kugou.com/app/i/getSongInfo.php?hash=${id}&cmd=playInfo`,
          { Referer: "https://m.kugou.com/" }
        );
        const direct = cleanHttps(data?.url || "");
        if (direct) return sendJson(res, 200, { data: [{ url: direct }], source: "kugou" });
        const bvid = await tryBilibiliFallbackBvid(songName, songArtist, songDur);
        if (bvid) {
          return sendJson(res, 200, {
            data: [{ url: `/api/music?fn=stream&bvid=${encodeURIComponent(bvid)}` }],
            source: "bilibili",
          });
        }
        return sendJson(res, 200, { data: [{ url: "" }], source: "kugou" });
      }

      if (platform === "qq") {
        const kgUrl = await tryKugouFallbackUrl(songName, songArtist, songDur);
        if (kgUrl) return sendJson(res, 200, { data: [{ url: kgUrl }], source: "kugou" });
        const bvid = await tryBilibiliFallbackBvid(songName, songArtist, songDur);
        if (bvid) {
          return sendJson(res, 200, {
            data: [{ url: `/api/music?fn=stream&bvid=${encodeURIComponent(bvid)}` }],
            source: "bilibili",
          });
        }
        return sendJson(res, 200, { data: [{ url: "" }], source: "qq" });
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
      if (hit.url) return sendJson(res, 200, { data: [{ url: hit.url }], source: "netease" });

      if (songName) {
        const kgUrl = await tryKugouFallbackUrl(songName, songArtist, songDur);
        if (kgUrl) return sendJson(res, 200, { data: [{ url: kgUrl }], source: "kugou" });
        const bvid = await tryBilibiliFallbackBvid(songName, songArtist, songDur);
        if (bvid) {
          return sendJson(res, 200, {
            data: [{ url: `/api/music?fn=stream&bvid=${encodeURIComponent(bvid)}` }],
            source: "bilibili",
          });
        }
      }
      return sendJson(res, 200, { data: [{ url: "" }], source: "netease" });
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
      if (platform === "qq") {
        if (!/^[a-zA-Z0-9]{6,24}$/.test(id)) return sendJson(res, 200, []);
        const data = await fetchJson(
          `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${encodeURIComponent(id)}&format=json&g_tk=5381`,
          { Referer: "https://y.qq.com/" }
        );
        const lrc = data?.lyric ? Buffer.from(data.lyric, "base64").toString("utf8") : "";
        const tlrc = data?.trans ? Buffer.from(data.trans, "base64").toString("utf8") : "";
        return sendJson(res, 200, parseLrcServer(lrc, tlrc));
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
