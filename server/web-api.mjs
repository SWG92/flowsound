/**
 * FlowSound Web 产品线变体服务端中间件（零第三方依赖，挂载于 Vite dev / preview）：
 * 与桌面端 Rust 后端遵循完全相同的 API 契约，使网页端（localhost:3000 / 1420）
 * 可独立访问发现榜单、多平台搜索、乐评、歌词自动校准与音频流代理。
 */

import dns from "node:dns";
import { Readable } from "node:stream";
import { inflateSync } from "node:zlib";

// Windows 双栈环境下部分音乐源域名 IPv6 路由不通会引发 2~3 秒 Happy Eyeballs 退避，优先走 IPv4
try {
  dns.setDefaultResultOrder?.("ipv4first");
} catch { /* ignore */ }

const krcUpgradeCache = new Map();
const krcInFlight = new Map();
const KRC_CACHE_TTL_MS = 15 * 60 * 1000;

function normalizeKangxi(text = "") {
  return String(text).replace(/[\u2F00-\u2FD5]/g, (ch) => ch.normalize("NFKC"));
}

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const KRC_XOR_KEY = [64, 71, 97, 119, 94, 50, 116, 71, 81, 54, 49, 45, 206, 210, 110, 105];

const META_PATTERNS = [
  /^网易云音乐特别企划/,
  /^本歌曲来自/,
  /^本歌曲出自/,
  /^纯音乐，请欣赏$/,
  /^纯音乐,请欣赏$/,
  /^腾讯音乐人/,
  /^酷狗音乐人/,
];

const CREDIT_ROLE_RE =
  /^(作词|作詞|作曲|填词|填詞|编曲|編曲|制作人?|製作人?|监制|監製|混音师?|混音室|母带师?|母帶|母带工程师|录音师?|錄音|录音棚|录音室|音编|修音|音编修音|和声|和聲|和声编写|和声设计|和音|配唱|配唱制作人|人声|人聲|人声编辑|吉他|贝斯|貝斯|鼓|键盘|鍵盤|钢琴|鋼琴|弦乐|弦樂|管弦|指挥|指揮|萨克斯|小提琴|大提琴|出品人?|联合出品|音乐总监|艺人经纪|策划|宣发|發行|发行|统筹|統籌|封面|封面设计|文案|企划|企劃|经纪公司|經紀公司|版权|版權|词|曲|唱|OP|SP|原唱|翻唱|演唱|原曲|改编|改編|Lyrics|Composed|Written|Produced|Arranged|Mixed|Mastered|Programmed|Drums|Bass|Guitar|Piano|Strings|Backing|Vocal|Recording)/i;

function isMetaLine(text = "") {
  const t = normalizeKangxi(text).trim();
  if (!t || t === "//") return true;
  if (META_PATTERNS.some((p) => p.test(t))) return true;
  if (/^(Lyrics|Composed|Written|Produced|Arranged|Mixed|Mastered|Programmed)\s+by\b/i.test(t)) return true;
  return CREDIT_ROLE_RE.test(t) && /[：:]/.test(t);
}

function cleanHttps(u = "") {
  return u.startsWith("http://") ? "https://" + u.slice(7) : u;
}

function cleanNeteaseCover(u = "") {
  const s = cleanHttps(u);
  return s.includes("music.126.net/") ? s.split("?")[0] : s;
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
    const text = normalizeKangxi(
      line.replace(/\[(\d{2}):(\d{2})\.(\d{2,3})\]/g, "").replace(/<\d{2}:\d{2}\.\d{2,3}>/g, "")
    ).trim();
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
      const seg = normalizeKangxi(m[3]);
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

function isZeroBanner(text, lineIdx, startMs, durMs) {
  if (lineIdx !== 0 || startMs > 600) return false;
  if (durMs === 0) return true;
  return /\s[-—–]\s/.test(text.trim());
}

function decodeKrcBase64(b64 = "") {
  try {
    const buf = Buffer.from(b64, "base64");
    if (buf.length <= 4 || buf.subarray(0, 4).toString("ascii") !== "krc1") return "";
    const payload = Buffer.allocUnsafe(buf.length - 4);
    for (let i = 4; i < buf.length; i++) {
      payload[i - 4] = buf[i] ^ KRC_XOR_KEY[(i - 4) & 15];
    }
    return inflateSync(payload).toString("utf8");
  } catch {
    return "";
  }
}

function parseKrcServer(krc = "", fallbackTlrc = "", extraAdjustMs = 0) {
  if (!krc || !krc.trim()) return [];
  const offsetMatch = krc.match(/\[offset:\s*([+-]?\d+)\s*\]/i);
  const offsetMs = offsetMatch ? Math.max(-15000, Math.min(15000, Number(offsetMatch[1]))) : 0;
  const adjustMs = Number.isFinite(extraAdjustMs)
    ? Math.max(-10000, Math.min(10000, extraAdjustMs))
    : 0;
  const totalOffsetMs = Math.max(-15000, Math.min(15000, offsetMs + adjustMs));

  let krcTrans = [];
  const langMatch = krc.match(/\[language:([A-Za-z0-9+/=]+)\]/);
  if (langMatch) {
    try {
      const langJson = JSON.parse(Buffer.from(langMatch[1], "base64").toString("utf8"));
      const block = (langJson?.content || []).find((c) => c?.type === 1 && Array.isArray(c.lyricContent));
      if (block) {
        krcTrans = block.lyricContent.map((row) => (Array.isArray(row) ? row.join("").trim() : ""));
      }
    } catch { /* ignore */ }
  }

  const transMap = new Map();
  for (const line of fallbackTlrc.split(/\r?\n/)) {
    const stamps = [...line.matchAll(/\[(\d{2}):(\d{2})\.(\d{2,3})\]/g)];
    const text = line.replace(/\[(\d{2}):(\d{2})\.(\d{2,3})\]/g, "").trim();
    if (!stamps.length || !text || text === "//") continue;
    for (const m of stamps) {
      const t = Number(m[1]) * 60 + Number(m[2]) + Number(m[3]) / (m[3].length === 3 ? 1000 : 100);
      transMap.set(Math.round(t * 100), text);
    }
  }

  const out = [];
  let rawIdx = 0;
  for (const rawLine of krc.split(/\r?\n/)) {
    const line = rawLine.replace(/^\uFEFF/, "").trim();
    const hm = line.match(/^\[(\d+),(\d+)\](.*)$/);
    if (!hm) continue;
    const idx = rawIdx++;
    const rawStart = Number(hm[1]);
    const lineDur = Number(hm[2]);
    const body = hm[3];
    if (rawStart === 0 && lineDur === 0) continue;

    const lineStart = Math.max(0, rawStart - totalOffsetMs);
    const syllables = [];
    let full = "";
    for (const m of body.matchAll(/<(\d+),(\d+),\d+>([^<]*)/g)) {
      const rel = Number(m[1]);
      const dur = Number(m[2]);
      const seg = normalizeKangxi(m[3]);
      if (!seg) continue;
      const absMs = Math.max(0, rawStart + rel - totalOffsetMs);
      syllables.push({ time: absMs / 1000, duration: Math.max(0.01, dur / 1000), text: seg });
      full += seg;
    }
    if (!full) full = normalizeKangxi(body.replace(/<\d+,\d+,\d+>/g, ""));
    const text = full.trim();
    if (isMetaLine(text) || isZeroBanner(text, idx, rawStart, lineDur)) continue;

    const sec = lineStart / 1000;
    let transText = krcTrans[idx] && krcTrans[idx] !== "//" ? krcTrans[idx] : undefined;
    if (!transText && transMap.size) {
      const key = Math.round((rawStart / 1000) * 100);
      if (transMap.has(key)) transText = transMap.get(key);
      else {
        for (const [k, v] of transMap) {
          if (Math.abs(k - key) <= 75) { transText = v; break; }
        }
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

function extractCleanLookupMeta(rawName = "", rawArtist = "", isBilibili = false) {
  const fullTitle = String(rawName || "").trim();
  let name = fullTitle;
  let artist = String(rawArtist || "").trim();
  const book = fullTitle.match(/《([^》]{1,48})》/);
  if (book) {
    const afterBook = fullTitle.slice((book.index || 0) + book[0].length);
    const artMatch = afterBook.match(/^\s*[-—–]\s*([^\s\-—–|｜'‘"“【\[(]{1,24})/);
    if (artMatch) {
      artist = artMatch[1].trim();
    } else if (isBilibili && artist && !fullTitle.includes(artist)) {
      // B站 UP 主昵称通常并非原唱歌手，若标题未出现该名字则清空以免误筛
      artist = "";
    }
    name = book[1].trim();
  } else {
    name = fullTitle
      .replace(/【[^】]*】|\[[^\]]*\]/g, " ")
      .replace(/[“"‘'][^”"’']{6,}[”"’']/g, " ")
      .split(/[|｜#]/)[0]
      .trim();
    if (isBilibili && artist && !fullTitle.includes(artist)) {
      artist = "";
    }
  }
  return { name, artist };
}

async function downloadKugouKrcCandidate(cand, fallbackTlrc = "") {
  if (!cand?.id || !cand?.accesskey) return [];
  const dl = await fetchJson(
    `https://lyrics.kugou.com/download?ver=1&client=pc&id=${encodeURIComponent(cand.id)}&accesskey=${encodeURIComponent(cand.accesskey)}&fmt=krc&charset=utf8`,
    { Referer: "https://m.kugou.com/" },
    2800
  );
  const decoded = decodeKrcBase64(dl?.content || "");
  if (!decoded) return [];
  const lines = parseKrcServer(decoded, fallbackTlrc, Number(cand.adjust) || 0);
  return lines.some((l) => l.syllables?.length) ? lines : [];
}

function rankDirectKugouKrcCandidates(candidates, name, firstArtist, durationMs, maxDiffMs) {
  return (candidates || [])
    .filter((c) => c?.id && c?.accesskey && (c?.song || c?.title))
    .map((c) => {
      const rawDur = Number(c.duration || 0);
      // lyrics.kugou.com/search returns duration in milliseconds; guard only if seconds appear.
      const candDurMs = rawDur > 0 && rawDur < 2000 ? rawDur * 1000 : rawDur;
      const candSong = {
        name: c.song || c.title || "",
        artists: String(c.singer || "")
          .split(/[、,，/／&]/)
          .map((s) => s.trim())
          .filter(Boolean)
          .map((n) => ({ name: n })),
        duration: candDurMs,
      };
      const durDiff = durationMs > 0 && candDurMs > 0 ? Math.abs(durationMs - candDurMs) : 0;
      const baseScore = scoreCrossPlatformSong(name, firstArtist, durationMs, candSong);
      const rank =
        baseScore +
        (Number(c.krctype) === 2 ? 12 : 0) +
        Math.min(18, Math.floor((Number(c.score) || 0) / 4)) -
        Math.floor(durDiff / 400);
      return { baseScore, rank, durDiff, candDurMs, cand: c };
    })
    .filter(
      (x) =>
        x.baseScore >= 50 &&
        (durationMs <= 0 || x.candDurMs <= 0 || x.durDiff <= maxDiffMs)
    )
    .sort((a, b) => b.rank - a.rank);
}

async function fetchKugouKrcByHash(hash, keyword = "", durationMs = 0, fallbackTlrc = "") {
  if (!KUGOU_HASH_RE.test(hash)) return [];
  const dur = durationMs > 0 ? Math.round(durationMs) : 200000;
  const kw = keyword.trim() || hash;
  const search = await fetchJson(
    `https://lyrics.kugou.com/search?ver=1&man=yes&client=pc&keyword=${encodeURIComponent(kw)}&duration=${dur}&hash=${hash}`,
    { Referer: "https://m.kugou.com/" }
  );
  const cand = search?.candidates?.[0];
  if (!cand?.id || !cand?.accesskey) return [];
  const krcLines = await downloadKugouKrcCandidate(cand, fallbackTlrc).catch(() => []);
  if (krcLines.length) return krcLines;
  const dlLrc = await fetchJson(
    `https://lyrics.kugou.com/download?ver=1&client=pc&id=${encodeURIComponent(cand.id)}&accesskey=${encodeURIComponent(cand.accesskey)}&fmt=lrc&charset=utf8`,
    { Referer: "https://m.kugou.com/" }
  );
  const lrcRaw = dlLrc?.content ? Buffer.from(dlLrc.content, "base64").toString("utf8") : "";
  return parseLrcServer(lrcRaw, fallbackTlrc);
}

async function tryKugouKrcUpgrade(rawName, rawArtist, durationMs = 0, fallbackTlrc = "", maxDiffMs = 4500, isBilibili = false) {
  const { name, artist } = extractCleanLookupMeta(rawName, rawArtist, isBilibili);
  if (!name) return [];
  const firstArtist = (artist || "").split(/[\/,&、]/)[0]?.trim() || "";
  const q = `${name} ${firstArtist}`.trim();
  const directKw = firstArtist ? `${firstArtist} - ${name}` : name;
  const searchDur = durationMs > 0 ? Math.round(durationMs) : 200000;
  const cacheKey = `${q.toLowerCase()}|${Math.round((durationMs || 0) / 1000)}`;
  const cached = krcUpgradeCache.get(cacheKey);
  if (cached && Date.now() - cached.at < KRC_CACHE_TTL_MS) {
    return cached.lines.map((l) => ({ ...l }));
  }
  const existing = krcInFlight.get(cacheKey);
  if (existing) {
    const shared = await existing;
    return shared.map((l) => ({ ...l }));
  }
  const task = (async () => {
    try {
      // 1. Primary path: query lyrics.kugou.com/search directly (1 round-trip, ms-level duration matching).
      let valid = [];
      try {
        const directSearch = await fetchJson(
          `https://lyrics.kugou.com/search?ver=1&man=yes&client=pc&keyword=${encodeURIComponent(directKw)}&duration=${searchDur}`,
          { Referer: "https://m.kugou.com/" },
          3800
        );
        const ranked = rankDirectKugouKrcCandidates(
          directSearch?.candidates,
          name,
          firstArtist,
          durationMs,
          maxDiffMs
        );
        for (const item of ranked.slice(0, 2)) {
          const lines = await downloadKugouKrcCandidate(item.cand, fallbackTlrc).catch(() => []);
          if (lines.length) {
            valid = lines;
            break;
          }
        }
      } catch { /* fall through to mobiles.kugou.com hash search */ }

      // 2. Fallback path: search by song metadata to get a hash, then query lyrics.kugou.com.
      if (!valid.length) {
        const data = await fetchJson(
          `https://mobiles.kugou.com/api/v3/search/song?format=json&keyword=${encodeURIComponent(q)}&page=1&pagesize=8&showtype=1`,
          { Referer: "https://m.kugou.com/" },
          3200
        );
        const candidates = (data?.data?.info || [])
          .filter((it) => it?.hash && it?.songname)
          .map((it) => {
            const song = {
              name: it.songname || "",
              artists: String(it.singername || "")
                .split(/[、,，/／&]/)
                .map((s) => s.trim())
                .filter(Boolean)
                .map((n) => ({ name: n })),
              duration: (it.duration || 0) * 1000,
              hash: it.hash,
            };
            const durDiff = durationMs > 0 && song.duration > 0 ? Math.abs(durationMs - song.duration) : 0;
            const score = scoreCrossPlatformSong(name, firstArtist, durationMs, song) - Math.floor(durDiff / 600);
            return { score, durDiff, song };
          })
          .filter((x) => x.score >= 52 && (durationMs <= 0 || x.song.duration <= 0 || x.durDiff <= maxDiffMs))
          .sort((a, b) => b.score - a.score);
        if (candidates.length) {
          const best = candidates[0].song;
          const lines = await fetchKugouKrcByHash(best.hash, q, best.duration || durationMs, fallbackTlrc);
          if (lines.some((l) => l.syllables?.length)) valid = lines;
        }
      }

      if (valid.length) {
        if (krcUpgradeCache.size > 240) krcUpgradeCache.clear();
        krcUpgradeCache.set(cacheKey, { lines: valid, at: Date.now() });
      }
      return valid;
    } catch {
      return [];
    } finally {
      if (krcInFlight.get(cacheKey) === task) krcInFlight.delete(cacheKey);
    }
  })();
  krcInFlight.set(cacheKey, task);
  const res = await Promise.race([
    task,
    new Promise((resolve) => setTimeout(() => resolve([]), 4800)),
  ]);
  return res.map((l) => ({ ...l }));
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

async function fetchJson(url, headers = {}, timeoutMs = 6000) {
  const r = await fetch(url, {
    headers: { "User-Agent": UA, ...headers },
    signal: AbortSignal.timeout(timeoutMs),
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
const resolvedUrlCache = new Map();
const RESOLVED_URL_TTL = 3 * 60 * 1000;
const RESOLVED_URL_MAX = 160;
const BVID_RE = /^BV[a-zA-Z0-9]{6,20}$/;
const QQ_MID_RE = /^[a-zA-Z0-9]{6,24}$/;
const KUGOU_HASH_RE = /^[a-fA-F0-9]{16,64}$/;
const KUWO_RID_RE = /^\d{1,20}$/;
const MIGU_CID_RE = /^\d{6,32}$/;
const MIGU_CHANNEL = "0146921";
const MIGU_USER_ID = "15548614588710179085069";

function decodeKuwoEntities(str = "") {
  return String(str)
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();
}

function isKuwoPlaceholderUrl(url = "") {
  const lower = String(url).toLowerCase();
  return lower.includes("588957081.mp3") || lower.includes("/nf/resource/n1/69/32/588957081");
}

function pickMiguCover(item) {
  const items = Array.isArray(item?.imgItems) ? item.imgItems : [];
  const byType = (t) => items.find((x) => x?.imgSizeType === t && x?.img)?.img;
  return cleanHttps(byType("02") || byType("03") || items[0]?.img || "");
}

function estimateMiguDurationMs(item) {
  const list = item?.newRateFormats || item?.rateFormats || [];
  for (const fmt of list) {
    const size = Number(fmt?.size || fmt?.androidSize || 0);
    if (!Number.isFinite(size) || size <= 0) continue;
    if (fmt?.formatType === "PQ") return Math.round(size / 16);
    if (fmt?.formatType === "HQ") return Math.round(size / 40);
  }
  return 0;
}

async function searchMigu(kw, limit = 25, page = 1) {
  const safeLimit = Math.min(30, Math.max(1, limit));
  const safePage = Math.max(1, page);
  const data = await fetchJson(
    `https://pd.musicapp.migu.cn/MIGUM2.0/v1.0/content/search_all.do?text=${encodeURIComponent(kw)}&pageNo=${safePage}&pageSize=${safeLimit}&searchSwitch=%7B%22song%22%3A1%7D`,
    { channel: MIGU_CHANNEL }
  );
  if (data?.code !== "000000") return { songs: [], total: 0, hasMore: false };
  const total = Number(data?.songResultData?.totalCount || 0);
  const songs = [];
  for (const item of data?.songResultData?.result || []) {
    const contentId = String(item?.contentId || "").trim();
    const name = String(item?.name || "").trim();
    if (!MIGU_CID_RE.test(contentId) || !name) continue;
    const artists = (item?.singers || [])
      .map((s) => ({ id: 0, name: String(s?.name || "").trim() }))
      .filter((s) => s.name);
    const qualities = [];
    for (const fmt of item?.newRateFormats || item?.rateFormats || []) {
      const mapped = fmt?.formatType === "PQ" ? "standard" : fmt?.formatType === "HQ" ? "high" : (fmt?.formatType === "SQ" || fmt?.formatType === "ZQ") ? "lossless" : "";
      if (mapped && !qualities.includes(mapped)) qualities.push(mapped);
    }
    songs.push({
      id: hashStrToId(contentId),
      name,
      artists,
      album: { id: 0, name: String(item?.albums?.[0]?.name || "").trim(), picUrl: pickMiguCover(item) },
      duration: estimateMiguDurationMs(item),
      fee: 0,
      platform: "migu",
      platformId: contentId,
      ...(qualities.length ? { qualities } : {}),
    });
  }
  return { songs, total, hasMore: safePage * safeLimit < total };
}

async function resolveMiguDirectUrl(contentId, br = "320000") {
  if (!MIGU_CID_RE.test(String(contentId))) return "";
  const tiers = Number(br) >= 320000 ? ["HQ", "PQ"] : ["PQ"];
  for (const tf of tiers) {
    try {
      const url = `https://app.pd.nf.migu.cn/MIGUM2.0/v1.0/content/sub/listenSong.do?toneFlag=${tf}&netType=00&userId=${MIGU_USER_ID}&ua=Android_migu&version=5.1&copyrightId=0&contentId=${contentId}&resourceType=2&channel=0`;
      const resp = await fetch(url, {
        headers: { "User-Agent": UA },
        redirect: "manual",
        signal: AbortSignal.timeout(5000),
      });
      if (resp.status >= 300 && resp.status < 400) {
        const loc = (resp.headers.get("location") || "").trim();
        if (loc.startsWith("http://") || loc.startsWith("https://")) return cleanHttps(loc);
      }
    } catch { /* try next tier */ }
  }
  return "";
}

async function searchKuwo(kw, limit = 25, page = 1) {
  const safeLimit = Math.min(30, Math.max(1, limit));
  const pn = Math.max(0, page - 1);
  const data = await fetchJson(
    `https://search.kuwo.cn/r.s?all=${encodeURIComponent(kw)}&ft=music&rformat=json&encoding=utf8&pcjson=1&vipver=1&pn=${pn}&rn=${safeLimit}`,
    {}
  );
  const total = Number(data?.TOTAL || 0);
  const free = [];
  const catalog = [];
  for (const item of data?.abslist || []) {
    const rid = String(item?.MUSICRID || "").replace(/^MUSIC_/, "").trim();
    const name = decodeKuwoEntities(item?.SONGNAME || "");
    if (!KUWO_RID_RE.test(rid) || !name) continue;
    const artists = decodeKuwoEntities(item?.ARTIST || "")
      .split(/[&/、,，]/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 5)
      .map((n) => ({ id: 0, name: n }));
    const shortPic = String(item?.web_albumpic_short || "").trim();
    const picUrl = shortPic
      ? `https://img4.kuwo.cn/star/albumcover/${shortPic.replace(/^120\//, "300/")}`
      : cleanHttps(String(item?.hts_MVPIC || "").trim());
    const song = {
      id: hashStrToId(rid),
      name,
      artists,
      album: { id: 0, name: decodeKuwoEntities(item?.ALBUM || ""), picUrl },
      duration: Math.max(0, Number(item?.DURATION || 0)) * 1000,
      fee: 0,
      platform: "kuwo",
      platformId: rid,
      qualities: ["standard", "high"],
    };
    const tpay = String(item?.tpay ?? "");
    const listenFragment = String(item?.payInfo?.listen_fragment ?? "");
    if (tpay === "0" && listenFragment !== "1") free.push(song);
    else catalog.push(song);
  }
  const songs = [...free, ...catalog];
  return { songs, total, hasMore: (pn + 1) * safeLimit < total };
}

async function resolveKuwoDirectUrl(rid) {
  if (!KUWO_RID_RE.test(String(rid))) return "";
  try {
    // 严禁附加 &br=320kmp3，实测会返回 181KB VIP 提示音
    const resp = await fetch(
      `https://antiserver.kuwo.cn/anti.s?type=convert_url&rid=MUSIC_${rid}&format=mp3&response=url`,
      { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(5000) }
    );
    if (!resp.ok) return "";
    const trimmed = (await resp.text()).trim();
    if ((!trimmed.startsWith("http://") && !trimmed.startsWith("https://")) || isKuwoPlaceholderUrl(trimmed)) {
      return "";
    }
    return cleanHttps(trimmed);
  } catch {
    return "";
  }
}

async function fetchKuwoOfficialLyrics(rid) {
  if (!KUWO_RID_RE.test(String(rid))) return [];
  try {
    const data = await fetchJson(
      `https://m.kuwo.cn/newh5/singles/songinfoandlrc?musicId=${rid}`,
      {},
      3800
    );
    const list = data?.data?.lrclist || [];
    const out = [];
    for (const item of list) {
      const text = decodeKuwoEntities(item?.lineLyric || "");
      const time = Number(item?.time);
      if (!text || isMetaLine(text) || !Number.isFinite(time) || time < 0) continue;
      out.push({ time, text });
    }
    out.sort((a, b) => a.time - b.time);
    for (let i = 0; i < out.length - 1; i++) {
      if (out[i + 1].time > out[i].time) out[i].endTime = out[i + 1].time;
    }
    return out;
  } catch {
    return [];
  }
}

function getCachedResolvedUrl(key) {
  const hit = resolvedUrlCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at >= RESOLVED_URL_TTL) {
    resolvedUrlCache.delete(key);
    return null;
  }
  return hit.value;
}

function setCachedResolvedUrl(key, value) {
  if (!value?.url) return;
  if (resolvedUrlCache.size >= RESOLVED_URL_MAX) {
    const now = Date.now();
    for (const [k, v] of resolvedUrlCache) {
      if (now - v.at >= RESOLVED_URL_TTL) resolvedUrlCache.delete(k);
    }
    if (resolvedUrlCache.size >= RESOLVED_URL_MAX) {
      const oldest = resolvedUrlCache.keys().next().value;
      if (oldest !== undefined) resolvedUrlCache.delete(oldest);
    }
  }
  resolvedUrlCache.set(key, { value, at: Date.now() });
}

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

async function resolveBilibiliAudioUrl(bvid, fresh = false) {
  if (!BVID_RE.test(bvid)) return "";
  if (!fresh) {
    const hit = biliAudioCache.get(bvid);
    if (hit && Date.now() - hit.at < BILI_AUDIO_TTL) return hit.url;
  } else {
    biliAudioCache.delete(bvid);
  }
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
        picUrl: albumMid ? `https://y.gtimg.cn/music/photo_new/T002R300x300M000${albumMid}.jpg` : "",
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

async function resolveNeteaseDirectUrl(id, br = "320000") {
  if (!/^\d{1,16}$/.test(String(id))) return "";
  const fetchNe = async (rate) => {
    const d = await fetchJson(
      `https://music.163.com/api/song/enhance/player/url?ids=[${id}]&br=${rate}`,
      { Referer: "https://music.163.com/" }
    );
    const it = d?.data?.[0];
    if (!it || it.freeTrialInfo) return { url: "", fee: it?.fee };
    return { url: cleanHttps(it.url || ""), fee: it?.fee };
  };
  try {
    let hit = await fetchNe(br);
    if (!hit.url && br !== "128000" && (hit.fee === 8 || hit.fee === 0)) {
      hit = await fetchNe("128000");
    }
    return hit.url || "";
  } catch {
    return "";
  }
}

async function resolveQQDirectUrl(songmid) {
  if (!songmid || songmid === "0" || !QQ_MID_RE.test(songmid)) return "";
  const guid = (
    globalThis.crypto?.randomUUID?.().replace(/-/g, "") ||
    `${Date.now().toString(16)}${Math.random().toString(16).slice(2, 14)}`
  ).toUpperCase();
  const fetchVkey = async (extraParam = {}) => {
    const reqData = {
      req_0: {
        module: "vkey.GetVkeyServer",
        method: "CgiGetVkey",
        param: {
          guid,
          songmid: [songmid],
          songtype: [0],
          uin: "0",
          loginflag: 0,
          platform: "20",
          ...extraParam,
        },
      },
    };
    const url = `https://u.y.qq.com/cgi-bin/musicu.fcg?format=json&data=${encodeURIComponent(
      JSON.stringify(reqData)
    )}`;
    const data = await fetchJson(url, { Referer: "https://y.qq.com/" });
    const req0Data = data?.req_0?.data;
    const purl = String(req0Data?.midurlinfo?.[0]?.purl || "").trim();
    const sip = Array.isArray(req0Data?.sip)
      ? String(req0Data.sip.find((h) => typeof h === "string" && h.trim()) || "").trim()
      : "";
    if (!purl || !sip) return "";
    return cleanHttps(`${sip}${purl}`);
  };
  try {
    const direct = await fetchVkey();
    if (direct) return direct;
    return await fetchVkey({ filename: [`M500${songmid}.mp3`] });
  } catch {
    return "";
  }
}

async function resolveKugouDirectUrl(hash) {
  if (!KUGOU_HASH_RE.test(hash)) return "";
  try {
    const data = await fetchJson(
      `https://m.kugou.com/app/i/getSongInfo.php?hash=${hash}&cmd=playInfo`,
      { Referer: "https://m.kugou.com/" }
    );
    return cleanHttps(
      data?.url || (Array.isArray(data?.backup_url) ? data.backup_url.find(Boolean) : "") || ""
    );
  } catch {
    return "";
  }
}

function scoreCrossPlatformSong(targetName, targetArtist, durationMs, cand) {
  const tName = normMatchText(targetName);
  const cName = normMatchText(cand?.name || "");
  if (!tName || !cName) return 0;

  let score = 0;
  if (cName === tName) score += 55;
  else if (cName.includes(tName) || tName.includes(cName)) score += 35;
  else return 0;

  const tArtist = normMatchText((targetArtist || "").split(/[\/,&、]/)[0] || "");
  const cArtists = (cand?.artists || []).map((a) => normMatchText(a?.name || "")).filter(Boolean);
  if (tArtist && cArtists.length) {
    const matched = cArtists.some((ca) => ca === tArtist || (tArtist.length >= 2 && (ca.includes(tArtist) || tArtist.includes(ca))));
    if (matched) score += 35;
    else return 0;
  }

  const tLower = String(targetName || "").toLowerCase();
  const cLower = String(cand?.name || "").toLowerCase();
  for (const tag of ["伴奏", "instrumental", "dj", "翻唱", "cover", "remix", "降调", "升调", "0.8x"]) {
    if (cLower.includes(tag) && !tLower.includes(tag)) score -= 45;
  }

  const cDur = Number(cand?.duration || 0);
  if (durationMs > 0 && cDur > 0) {
    const diff = Math.abs(durationMs - cDur);
    if (diff <= 10_000) score += 10;
    else if (diff > 35_000) score -= 30;
  }
  return score;
}

async function tryNeteaseFallbackUrl(name, artist, durationMs, br = "320000") {
  if (!name) return null;
  try {
    const firstArtist = (artist || "").split(/[\/,&、]/)[0] || "";
    const q = `${name} ${firstArtist}`.trim();
    const data = await fetchJson(
      `https://music.163.com/api/cloudsearch/pc?s=${encodeURIComponent(q)}&type=1&offset=0&limit=8`,
      { Referer: "https://music.163.com/" }
    );
    const list = (data?.result?.songs || [])
      .map(mapNeteaseTrack)
      .filter(Boolean)
      .map((cand) => ({ score: scoreCrossPlatformSong(name, artist, durationMs, cand), song: cand }))
      .filter((x) => x.score >= 55)
      .sort((a, b) => b.score - a.score);
    for (const cand of list.slice(0, 2)) {
      const url = await resolveNeteaseDirectUrl(cand.song.platformId, br);
      if (url) return { url, matched: cand.song, source: "netease" };
    }
  } catch {
    // ignore
  }
  return null;
}

async function tryQQFallbackUrl(name, artist, durationMs) {
  if (!name) return null;
  try {
    const firstArtist = (artist || "").split(/[\/,&、]/)[0] || "";
    const q = `${name} ${firstArtist}`.trim();
    let res = await searchQQ(q);
    if (!res.songs.length && firstArtist) {
      res = await searchQQ(name);
    }
    const list = (res.songs || [])
      .map((cand) => ({ score: scoreCrossPlatformSong(name, artist, durationMs, cand), song: cand }))
      .filter((x) => x.score >= 55)
      .sort((a, b) => b.score - a.score);
    for (const cand of list.slice(0, 2)) {
      const url = await resolveQQDirectUrl(cand.song.platformId);
      if (url) return { url, matched: cand.song, source: "qq" };
    }
  } catch {
    // ignore
  }
  return null;
}

async function tryMiguFallbackUrl(name, artist, durationMs, br = "320000") {
  if (!name) return null;
  try {
    const firstArtist = (artist || "").split(/[\/,&、]/)[0] || "";
    const q = `${name} ${firstArtist}`.trim();
    const res = await searchMigu(q, 8, 1);
    const list = (res.songs || [])
      .map((cand) => ({ score: scoreCrossPlatformSong(name, artist, durationMs, cand), song: cand }))
      .filter((x) => x.score >= 55)
      .sort((a, b) => b.score - a.score);
    for (const cand of list.slice(0, 2)) {
      const url = await resolveMiguDirectUrl(cand.song.platformId, br);
      if (url) return { url, matched: cand.song, source: "migu" };
    }
  } catch { /* ignore */ }
  return null;
}

async function tryKuwoFallbackUrl(name, artist, durationMs) {
  if (!name) return null;
  try {
    const firstArtist = (artist || "").split(/[\/,&、]/)[0] || "";
    const q = `${name} ${firstArtist}`.trim();
    const res = await searchKuwo(q, 8, 1);
    const list = (res.songs || [])
      .map((cand) => ({ score: scoreCrossPlatformSong(name, artist, durationMs, cand), song: cand }))
      .filter((x) => x.score >= 55)
      .sort((a, b) => b.score - a.score);
    for (const cand of list.slice(0, 2)) {
      const url = await resolveKuwoDirectUrl(cand.song.platformId);
      if (url) return { url, matched: cand.song, source: "kuwo" };
    }
  } catch { /* ignore */ }
  return null;
}

async function tryKugouFallbackUrl(name, artist, durationMs) {
  if (!name) return null;
  try {
    const q = `${name} ${artist}`.trim();
    const data = await fetchJson(
      `https://mobiles.kugou.com/api/v3/search/song?format=json&keyword=${encodeURIComponent(q)}&page=1&pagesize=8&showtype=1`,
      { Referer: "https://m.kugou.com/" }
    );
    const list = (data?.data?.info || [])
      .filter((item) => item?.hash && item.pay_type !== 3 && (item.privilege || 0) < 8)
      .map((item) => {
        const song = {
          id: parseInt(String(item.hash || "0").slice(0, 8), 16) || 0,
          name: item.songname || "",
          artists: String(item.singername || "")
            .split(/[、,，/／&]/)
            .map((s) => s.trim())
            .filter(Boolean)
            .map((n) => ({ id: 0, name: n })),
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
        return { score: scoreCrossPlatformSong(name, artist, durationMs, song), song };
      })
      .filter((x) => x.score >= 55)
      .sort((a, b) => b.score - a.score);
    for (const cand of list.slice(0, 2)) {
      const url = await resolveKugouDirectUrl(cand.song.platformId);
      if (url) return { url, matched: cand.song, source: "kugou" };
    }
  } catch {
    // ignore
  }
  return null;
}

async function tryBilibiliFallback(name, artist, durationMs, fresh = false) {
  if (!name) return null;
  try {
    const q = `${name} ${(artist || "").split(/[\/,&、]/)[0] || ""}`.trim();
    const res = await searchBilibili(q, 10, 1);
    const tName = normMatchText(name);
    const tArtist = normMatchText((artist || "").split(/[\/,&、]/)[0] || "");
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
        return { score, song: s };
      })
      .filter((x) => x.score >= 30 && BVID_RE.test(x.song.platformId))
      .sort((a, b) => b.score - a.score);
    for (const cand of scored.slice(0, 2)) {
      const audioUrl = await resolveBilibiliAudioUrl(cand.song.platformId, fresh).catch(() => "");
      if (audioUrl) {
        return {
          url: `/api/music?fn=stream&bvid=${encodeURIComponent(cand.song.platformId)}`,
          matched: cand.song,
          source: "bilibili",
        };
      }
    }
  } catch {
    // ignore
  }
  return null;
}

function raceFallbackSources(officialTasks, biliTask) {
  return new Promise((resolve) => {
    let settled = false;
    let officialRemaining = officialTasks.length;
    let biliReady = null;
    let biliDone = !biliTask;
    let biliGraceTimer = null;
    let hardTimer = null;

    const finish = (val) => {
      if (settled) return;
      settled = true;
      if (biliGraceTimer) clearTimeout(biliGraceTimer);
      if (hardTimer) clearTimeout(hardTimer);
      resolve(val);
    };

    if (officialRemaining === 0 && biliDone) {
      finish(null);
      return;
    }

    hardTimer = setTimeout(() => finish(biliReady), 4500);

    for (const task of officialTasks) {
      Promise.resolve(task)
        .then((hit) => {
          if (settled) return;
          if (hit?.url) {
            finish(hit);
            return;
          }
          officialRemaining--;
          if (officialRemaining <= 0) {
            if (biliReady) finish(biliReady);
            else if (biliDone) finish(null);
          }
        })
        .catch(() => {
          if (settled) return;
          officialRemaining--;
          if (officialRemaining <= 0) {
            if (biliReady) finish(biliReady);
            else if (biliDone) finish(null);
          }
        });
    }

    if (biliTask) {
      Promise.resolve(biliTask)
        .then((hit) => {
          if (settled) return;
          biliDone = true;
          if (hit?.url) {
            biliReady = hit;
            if (officialRemaining <= 0) {
              finish(biliReady);
            } else {
              biliGraceTimer = setTimeout(() => finish(biliReady), 280);
            }
          } else if (officialRemaining <= 0) {
            finish(null);
          }
        })
        .catch(() => {
          if (settled) return;
          biliDone = true;
          if (officialRemaining <= 0) finish(null);
        });
    }
  });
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
      const raw = (data?.playlist?.tracks || []).map(mapNeteaseTrack).filter(Boolean);
      const tracks = await prioritizePlayableNetease(raw);
      return sendJson(res, 200, { playlist: { name: data?.playlist?.name || "", tracks } });
    }

    if (fn === "playlist/full") {
      const id = parsed.searchParams.get("id") || "";
      if (!/^\d{1,16}$/.test(id)) return sendJson(res, 400, { error: "Invalid playlist id" });
      const data = await fetchJson(
        `https://music.163.com/api/v6/playlist/detail?id=${id}&n=200`,
        { Referer: "https://music.163.com/" }
      );
      const pl = data?.playlist || {};
      const raw = (pl.tracks || []).map(mapNeteaseTrack).filter(Boolean);
      const tracks = await prioritizePlayableNetease(raw);
      return sendJson(res, 200, {
        id: String(pl.id || id),
        name: pl.name || "精选歌单",
        coverUrl: cleanNeteaseCover(pl.coverImgUrl || tracks[0]?.album?.picUrl || ""),
        playCount: Number(pl.playCount || 0),
        trackCount: Number(pl.trackCount || tracks.length),
        creator: pl.creator?.nickname || "FlowSound 精选",
        description: String(pl.description || "").trim(),
        tags: Array.isArray(pl.tags) ? pl.tags.map(String) : [],
        tracks,
      });
    }

    if (fn === "top/playlist") {
      const cat = (parsed.searchParams.get("cat") || "全部").trim() || "全部";
      const offset = Math.max(0, Number(parsed.searchParams.get("offset") || 0));
      const limit = Math.min(48, Math.max(1, Number(parsed.searchParams.get("limit") || 24)));
      const data = await fetchJson(
        `https://music.163.com/api/playlist/list?cat=${encodeURIComponent(cat)}&order=hot&offset=${offset}&limit=${limit}`,
        { Referer: "https://music.163.com/" }
      );
      const playlists = (data?.playlists || [])
        .filter((p) => p?.id && p?.name)
        .map((p) => ({
          id: String(p.id),
          name: String(p.name),
          coverUrl: cleanNeteaseCover(p.coverImgUrl || ""),
          playCount: Number(p.playCount || 0),
          trackCount: Number(p.trackCount || 0),
          creator: p.creator?.nickname || "",
          description: String(p.description || "").trim(),
          tags: Array.isArray(p.tags) ? p.tags.map(String) : [],
        }));
      const total = Number(data?.total || 0);
      return sendJson(res, 200, {
        playlists,
        hasMore: Boolean(data?.more) || (total > 0 && offset + playlists.length < total),
      });
    }

    if (fn === "artist/detail") {
      let artistId = (parsed.searchParams.get("id") || "").trim();
      const rawName = (parsed.searchParams.get("name") || "").trim();
      if (!/^\d{1,16}$/.test(artistId) || artistId === "0") {
        artistId = "";
        if (rawName) {
          const searchAr = await fetchJson(
            `https://music.163.com/api/cloudsearch/pc?s=${encodeURIComponent(rawName)}&type=100&offset=0&limit=4`,
            { Referer: "https://music.163.com/" }
          ).catch(() => null);
          const list = searchAr?.result?.artists || [];
          const exact = list.find((a) => normMatchText(a?.name) === normMatchText(rawName)) || list[0];
          if (exact?.id) artistId = String(exact.id);
        }
      }

      if (!artistId && rawName) {
        // 独立音乐人/非网易云曲库歌手兜底：聚合搜索该歌手代表曲目
        const fallbackSearch = await fetchJson(
          `https://music.163.com/api/cloudsearch/pc?s=${encodeURIComponent(rawName)}&type=1&offset=0&limit=30`,
          { Referer: "https://music.163.com/" }
        ).catch(() => null);
        const rawTracks = (fallbackSearch?.result?.songs || []).map(mapNeteaseTrack).filter(Boolean);
        const hotSongs = await prioritizePlayableNetease(rawTracks);
        const albumMap = new Map();
        for (const s of hotSongs) {
          if (s.album?.id && s.album?.name && !albumMap.has(s.album.id)) {
            albumMap.set(s.album.id, { id: s.album.id, name: s.album.name, picUrl: s.album.picUrl || "" });
          }
        }
        return sendJson(res, 200, {
          id: 0,
          name: rawName,
          alias: [],
          picUrl: hotSongs[0]?.album?.picUrl || "",
          briefDesc: "",
          musicSize: hotSongs.length,
          albumSize: albumMap.size,
          hotSongs,
          albums: [...albumMap.values()],
        });
      }

      if (!artistId) return sendJson(res, 400, { error: "Missing artist id or name" });

      const data = await fetchJson(
        `https://music.163.com/api/v1/artist/${artistId}`,
        { Referer: "https://music.163.com/" }
      );
      const ar = data?.artist || {};
      const arName = ar.name || rawName || "未知歌手";
      const [hotSongs, albumSearch] = await Promise.all([
        prioritizePlayableNetease((data?.hotSongs || []).map(mapNeteaseTrack).filter(Boolean)),
        fetchJson(
          `https://music.163.com/api/cloudsearch/pc?s=${encodeURIComponent(arName)}&type=10&offset=0&limit=20`,
          { Referer: "https://music.163.com/" }
        ).catch(() => null),
      ]);

      const albumMap = new Map();
      for (const alb of albumSearch?.result?.albums || []) {
        if (!alb?.id || !alb?.name) continue;
        const ownerName = alb?.artist?.name || (alb?.artists || [])[0]?.name || "";
        if (ownerName && arName && normMatchText(ownerName) !== normMatchText(arName)) continue;
        albumMap.set(Number(alb.id), {
          id: Number(alb.id),
          name: String(alb.name),
          picUrl: cleanHttps(alb.picUrl || ""),
          publishTime: Number(alb.publishTime || 0) || undefined,
          size: Number(alb.size || 0) || undefined,
          subType: alb.subType || alb.type || undefined,
        });
      }
      for (const s of hotSongs) {
        if (s.album?.id && s.album?.name && !albumMap.has(s.album.id)) {
          albumMap.set(s.album.id, {
            id: s.album.id,
            name: s.album.name,
            picUrl: s.album.picUrl || "",
          });
        }
      }

      return sendJson(res, 200, {
        id: Number(ar.id || artistId),
        name: arName,
        alias: Array.isArray(ar.alias) ? ar.alias.map(String) : [],
        picUrl: cleanHttps(ar.picUrl || ar.img1v1Url || hotSongs[0]?.album?.picUrl || ""),
        briefDesc: String(ar.briefDesc || "").trim(),
        musicSize: Number(ar.musicSize || hotSongs.length),
        albumSize: Number(ar.albumSize || albumMap.size),
        hotSongs,
        albums: [...albumMap.values()].slice(0, 24),
      });
    }

    if (fn === "album/detail") {
      let albumId = (parsed.searchParams.get("id") || "").trim();
      const rawName = (parsed.searchParams.get("name") || "").trim();
      const rawArtist = (parsed.searchParams.get("artist") || "").trim();
      if (!/^\d{1,16}$/.test(albumId) || albumId === "0") {
        albumId = "";
        if (rawName) {
          const q = `${rawName} ${rawArtist}`.trim();
          const searchAlb = await fetchJson(
            `https://music.163.com/api/cloudsearch/pc?s=${encodeURIComponent(q)}&type=10&offset=0&limit=6`,
            { Referer: "https://music.163.com/" }
          ).catch(() => null);
          const list = searchAlb?.result?.albums || [];
          const exact =
            list.find(
              (a) =>
                normMatchText(a?.name) === normMatchText(rawName) &&
                (!rawArtist || normMatchText(a?.artist?.name || "") === normMatchText(rawArtist))
            ) ||
            list.find((a) => normMatchText(a?.name) === normMatchText(rawName)) ||
            list[0];
          if (exact?.id) albumId = String(exact.id);
        }
      }

      if (!albumId) return sendJson(res, 400, { error: "Missing album id or name" });

      const data = await fetchJson(
        `https://music.163.com/api/v1/album/${albumId}`,
        { Referer: "https://music.163.com/" }
      );
      const alb = data?.album || {};
      const albPic = cleanHttps(alb.picUrl || "");
      const albName = alb.name || rawName || "未知专辑";
      const albNumId = Number(alb.id || albumId);
      // 保持专辑原始曲序 1..N，不打乱曲序，也不丢弃需跨平台兜底的 VIP 曲目
      const songs = (data?.songs || [])
        .map((v) => {
          const mapped = mapNeteaseTrack(v);
          if (!mapped) return null;
          return {
            ...mapped,
            album: {
              id: mapped.album.id || albNumId,
              name: mapped.album.name || albName,
              picUrl: mapped.album.picUrl || albPic,
            },
          };
        })
        .filter(Boolean);

      return sendJson(res, 200, {
        id: albNumId,
        name: albName,
        picUrl: albPic,
        artistId: Number(alb.artist?.id || alb.artists?.[0]?.id || 0),
        artistName: alb.artist?.name || alb.artists?.[0]?.name || rawArtist || "",
        publishTime: Number(alb.publishTime || 0),
        company: String(alb.company || "").trim(),
        subType: String(alb.subType || alb.type || "").trim(),
        description: String(alb.description || alb.briefDesc || "").trim(),
        songs,
      });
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
      if (platform === "migu") {
        return sendJson(res, 200, await searchMigu(kw, limit, page));
      }
      if (platform === "kuwo") {
        return sendJson(res, 200, await searchKuwo(kw, limit, page));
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
      const target = (parsed.searchParams.get("target") || "").trim();
      const fresh = parsed.searchParams.get("fresh") === "1";

      // 直连模式或目标即原平台时先校验 ID 格式
      if (!target || target === platform) {
        if (platform === "bilibili" && !BVID_RE.test(id)) {
          return sendJson(res, 400, { error: "Invalid bvid" });
        }
        if (platform === "kugou" && !KUGOU_HASH_RE.test(id)) {
          return sendJson(res, 400, { error: "Invalid hash" });
        }
        if (platform === "netease" && !/^\d{1,16}$/.test(id)) {
          return sendJson(res, 400, { error: "Invalid song id" });
        }
        if (platform === "kuwo" && !KUWO_RID_RE.test(id)) {
          return sendJson(res, 400, { error: "Invalid kuwo rid" });
        }
        if (platform === "migu" && !MIGU_CID_RE.test(id)) {
          return sendJson(res, 400, { error: "Invalid migu contentId" });
        }
      }

      const cacheKey = `${platform}:${id}:${br}:${target || "auto"}`;
      if (fresh) {
        resolvedUrlCache.delete(cacheKey);
      } else {
        const cached = getCachedResolvedUrl(cacheKey);
        if (cached) {
          return sendJson(res, 200, {
            data: [{ url: cached.url }],
            source: cached.source,
            matched: cached.matched ?? null,
          });
        }
      }

      const resolveDirect = async (p) => {
        if (p === "bilibili") {
          const audioUrl = await resolveBilibiliAudioUrl(id, fresh);
          if (!audioUrl) return null;
          return {
            url: `/api/music?fn=stream&bvid=${encodeURIComponent(id)}`,
            source: "bilibili",
            matched: null,
          };
        }
        if (p === "kugou") {
          const direct = await resolveKugouDirectUrl(id);
          return direct ? { url: direct, source: "kugou", matched: null } : null;
        }
        if (p === "qq") {
          const direct = await resolveQQDirectUrl(id);
          return direct ? { url: direct, source: "qq", matched: null } : null;
        }
        if (p === "netease") {
          const direct = await resolveNeteaseDirectUrl(id, br);
          return direct ? { url: direct, source: "netease", matched: null } : null;
        }
        if (p === "migu") {
          const direct = await resolveMiguDirectUrl(id, br);
          return direct ? { url: direct, source: "migu", matched: null } : null;
        }
        if (p === "kuwo") {
          const direct = await resolveKuwoDirectUrl(id);
          return direct ? { url: direct, source: "kuwo", matched: null } : null;
        }
        return null;
      };

      const resolveCrossPlatform = (p) => {
        if (p === "netease") return tryNeteaseFallbackUrl(songName, songArtist, songDur, br);
        if (p === "migu") return tryMiguFallbackUrl(songName, songArtist, songDur, br);
        if (p === "qq") return tryQQFallbackUrl(songName, songArtist, songDur);
        if (p === "kugou") return tryKugouFallbackUrl(songName, songArtist, songDur);
        if (p === "kuwo") return tryKuwoFallbackUrl(songName, songArtist, songDur);
        if (p === "bilibili") return tryBilibiliFallback(songName, songArtist, songDur, fresh);
        return Promise.resolve(null);
      };

      // 1. 指定 target 平台：严格仅解析该平台，绝不跨源回落
      if (target) {
        const hit =
          target === platform
            ? await resolveDirect(target)
            : await resolveCrossPlatform(target);
        if (hit?.url) {
          setCachedResolvedUrl(cacheKey, { url: hit.url, source: target, matched: hit.matched ?? null });
          return sendJson(res, 200, {
            data: [{ url: hit.url }],
            source: target,
            matched: hit.matched ?? null,
          });
        }
        return sendJson(res, 200, { data: [{ url: "" }], source: target, matched: null });
      }

      // 2. 自动模式：无 Cookie 匿名 QQ 直接并发竞速（不先阻塞等待失效直链）
      if (platform === "qq" && songName) {
        const officialTasks = [
          resolveDirect("qq"),
          resolveCrossPlatform("netease"),
          resolveCrossPlatform("migu"),
          resolveCrossPlatform("kugou"),
          resolveCrossPlatform("kuwo"),
        ];
        const biliTask = tryBilibiliFallback(songName, songArtist, songDur, fresh);
        const winner = await raceFallbackSources(officialTasks, biliTask);
        if (winner?.url) {
          setCachedResolvedUrl(cacheKey, winner);
          return sendJson(res, 200, {
            data: [{ url: winner.url }],
            source: winner.source,
            matched: winner.matched ?? null,
          });
        }
        return sendJson(res, 200, { data: [{ url: "" }], source: platform, matched: null });
      }

      // 3. 其他平台自动模式：先直连原平台
      const primaryHit = await resolveDirect(platform);
      if (primaryHit?.url) {
        setCachedResolvedUrl(cacheKey, primaryHit);
        return sendJson(res, 200, {
          data: [{ url: primaryHit.url }],
          source: primaryHit.source,
          matched: primaryHit.matched ?? null,
        });
      }

      // 4. 原平台直连失败且非 B站原曲：并行竞速其余官方源与 B站兜底（官方优先，B站就绪后 280ms 宽限）
      if (platform !== "bilibili" && songName) {
        const otherOfficials = ["netease", "migu", "kugou", "kuwo", "qq"].filter((p) => p !== platform);
        const officialTasks = otherOfficials.map((p) => resolveCrossPlatform(p));
        const biliTask = tryBilibiliFallback(songName, songArtist, songDur, fresh);
        const winner = await raceFallbackSources(officialTasks, biliTask);
        if (winner?.url) {
          setCachedResolvedUrl(cacheKey, winner);
          return sendJson(res, 200, {
            data: [{ url: winner.url }],
            source: winner.source,
            matched: winner.matched ?? null,
          });
        }
      }

      return sendJson(res, 200, { data: [{ url: "" }], source: platform, matched: null });
    }

    if (fn === "lyric/candidates") {
      const name = parsed.searchParams.get("name") || "";
      const artist = parsed.searchParams.get("artist") || "";
      const kw = (parsed.searchParams.get("keyword") || `${artist} - ${name}`).trim();
      const durationMs = Number(parsed.searchParams.get("duration") || 0);
      if (!kw || kw === "-") return sendJson(res, 200, []);
      const searchDur = durationMs > 0 ? Math.round(durationMs) : 200000;
      const search = await fetchJson(
        `https://lyrics.kugou.com/search?ver=1&man=yes&client=pc&keyword=${encodeURIComponent(kw)}&duration=${searchDur}`,
        { Referer: "https://m.kugou.com/" },
        4500
      ).catch(() => null);
      const list = (search?.candidates || [])
        .filter((c) => c?.id && c?.accesskey)
        .slice(0, 12)
        .map((c) => {
          const rawDur = Number(c.duration || 0);
          const durMs = rawDur > 0 && rawDur < 2000 ? rawDur * 1000 : rawDur;
          return {
            id: String(c.id),
            accesskey: String(c.accesskey),
            song: String(c.song || c.title || ""),
            singer: String(c.singer || ""),
            duration: durMs,
            score: Number(c.score) || 0,
            krctype: Number(c.krctype) || 0,
            adjust: Number(c.adjust) || 0,
          };
        });
      return sendJson(res, 200, list);
    }

    if (fn === "lyric/by-candidate") {
      const id = parsed.searchParams.get("id") || "";
      const accesskey = parsed.searchParams.get("accesskey") || "";
      const adjust = Number(parsed.searchParams.get("adjust") || 0);
      if (!id || !accesskey) return sendJson(res, 200, []);
      const krcLines = await downloadKugouKrcCandidate({ id, accesskey, adjust }).catch(() => []);
      if (krcLines.length) return sendJson(res, 200, krcLines);
      const dlLrc = await fetchJson(
        `https://lyrics.kugou.com/download?ver=1&client=pc&id=${encodeURIComponent(id)}&accesskey=${encodeURIComponent(accesskey)}&fmt=lrc&charset=utf8`,
        { Referer: "https://m.kugou.com/" },
        3200
      ).catch(() => null);
      const lrcRaw = dlLrc?.content ? Buffer.from(dlLrc.content, "base64").toString("utf8") : "";
      return sendJson(res, 200, parseLrcServer(lrcRaw));
    }

    if (fn === "lyric") {
      const platform = parsed.searchParams.get("platform") || "netease";
      const id = parsed.searchParams.get("id") || "";
      const name = parsed.searchParams.get("name") || "";
      const artist = parsed.searchParams.get("artist") || "";
      const durationMs = Number(parsed.searchParams.get("duration") || 0);

      if (platform === "netease") {
        if (!/^\d{1,16}$/.test(id)) return sendJson(res, 200, []);
        // 并行启动 KRC 检索：若网易云自带 YRC 则立即返回不等酷狗；若无 YRC 则省去一半串行等待耗时
        const krcPromise = name ? tryKugouKrcUpgrade(name, artist, durationMs, "", 4500) : Promise.resolve([]);
        const data = await fetchJson(
          `https://music.163.com/api/song/lyric?lv=1&tv=-1&yv=1&id=${id}`,
          { Referer: "https://music.163.com/" },
          4000
        ).catch(() => null);
        const yrcRaw = data?.yrc?.lyric || "";
        const tlrcRaw = data?.tlyric?.lyric || "";
        if (yrcRaw.trim()) {
          const parsedYrc = parseYrcServer(yrcRaw, tlrcRaw);
          if (parsedYrc.length) return sendJson(res, 200, parsedYrc);
        }
        if (name) {
          const upgraded = await krcPromise;
          if (upgraded.length) {
            if (tlrcRaw && !upgraded.some((l) => l.transText)) {
              const tLines = parseLrcServer(tlrcRaw);
              for (const line of upgraded) {
                const hit = tLines.find((t) => Math.abs(t.time - line.time) <= 0.75);
                if (hit?.text) line.transText = hit.text;
              }
            }
            return sendJson(res, 200, upgraded);
          }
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
        const parsedLrc = parseLrcServer(lrc, tlrc);
        if (name && !parsedLrc.some((l) => l.syllables?.length)) {
          const upgraded = await tryKugouKrcUpgrade(name, artist, durationMs, tlrc, 4500);
          if (upgraded.length) return sendJson(res, 200, upgraded);
        }
        return sendJson(res, 200, parsedLrc);
      }
      if (platform === "kugou") {
        if (!KUGOU_HASH_RE.test(id)) return sendJson(res, 200, []);
        const lines = await fetchKugouKrcByHash(id, `${name} ${artist}`.trim(), durationMs);
        return sendJson(res, 200, lines);
      }
      if (platform === "kuwo") {
        const krcPromise = name ? tryKugouKrcUpgrade(name, artist, durationMs, "", 5500) : Promise.resolve([]);
        const [krcLines, officialLines] = await Promise.all([
          krcPromise,
          fetchKuwoOfficialLyrics(id),
        ]);
        return sendJson(res, 200, krcLines.length ? krcLines : officialLines);
      }
      if (platform === "migu" && name) {
        const krcLines = await tryKugouKrcUpgrade(name, artist, durationMs, "", 5500);
        if (krcLines.length) return sendJson(res, 200, krcLines);
        const firstArtist = (artist || "").split(/[\/,&、]/)[0] || "";
        const q = `${name} ${firstArtist}`.trim();
        const search = await fetchJson(
          `https://music.163.com/api/cloudsearch/pc?s=${encodeURIComponent(q)}&type=1&offset=0&limit=5`,
          { Referer: "https://music.163.com/" }
        ).catch(() => null);
        const cand = (search?.result?.songs || [])
          .map(mapNeteaseTrack)
          .filter(Boolean)
          .find((s) => durationMs <= 0 || !s.duration || Math.abs(s.duration - durationMs) <= 6500);
        if (cand) {
          const neData = await fetchJson(
            `https://music.163.com/api/song/lyric?lv=1&tv=-1&yv=1&id=${cand.id}`,
            { Referer: "https://music.163.com/" }
          ).catch(() => null);
          const yrc = neData?.yrc?.lyric || "";
          const tlrc = neData?.tlyric?.lyric || "";
          if (yrc.trim()) {
            const py = parseYrcServer(yrc, tlrc);
            if (py.length) return sendJson(res, 200, py);
          }
          const pl = parseLrcServer(neData?.lrc?.lyric || "", tlrc);
          if (pl.length) return sendJson(res, 200, pl);
        }
        return sendJson(res, 200, []);
      }
      if (platform === "bilibili" && name) {
        const krcLines = await tryKugouKrcUpgrade(name, artist, durationMs, "", 5500, true);
        if (krcLines.length) return sendJson(res, 200, krcLines);
        // KRC 未命中时回退检索网易云同曲歌词
        const { name: cleanName, artist: cleanArtist } = extractCleanLookupMeta(name, artist, true);
        if (cleanName) {
          const q = `${cleanName} ${(cleanArtist || "").split(/[\/,&、]/)[0] || ""}`.trim();
          const search = await fetchJson(
            `https://music.163.com/api/cloudsearch/pc?s=${encodeURIComponent(q)}&type=1&offset=0&limit=5`,
            { Referer: "https://music.163.com/" }
          ).catch(() => null);
          const cand = (search?.result?.songs || [])
            .map(mapNeteaseTrack)
            .filter(Boolean)
            .find((s) => durationMs <= 0 || !s.duration || Math.abs(s.duration - durationMs) <= 5500);
          if (cand) {
            const neData = await fetchJson(
              `https://music.163.com/api/song/lyric?lv=1&tv=-1&yv=1&id=${cand.id}`,
              { Referer: "https://music.163.com/" }
            ).catch(() => null);
            const yrc = neData?.yrc?.lyric || "";
            const tlrc = neData?.tlyric?.lyric || "";
            if (yrc.trim()) {
              const py = parseYrcServer(yrc, tlrc);
              if (py.length) return sendJson(res, 200, py);
            }
            const pl = parseLrcServer(neData?.lrc?.lyric || "", tlrc);
            if (pl.length) return sendJson(res, 200, pl);
          }
        }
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
