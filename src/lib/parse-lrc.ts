import type { LyricLine } from "./types";

// 网易云 / QQ / 酷狗歌词首尾自带的推广与版权元信息行
const META_PATTERNS = [
  /^网易云音乐特别企划/,
  /^本歌曲来自/,
  /^本歌曲出自/,
  /^纯音乐，请欣赏$/,
  /^纯音乐,请欣赏$/,
  /^腾讯音乐人/,
  /^酷狗音乐人/,
];

// 制作人员名单（credits）角色词：覆盖词曲编混录、音编修音、出品人、艺人经纪等全角色，必须配合冒号才过滤，绝不误伤正常歌词
const CREDIT_ROLE_RE =
  /^(作词|作詞|作曲|填词|填詞|编曲|編曲|制作人?|製作人?|监制|監製|混音师?|混音室|母带师?|母帶|母带工程师|录音师?|錄音|录音棚|录音室|音编|修音|音编修音|和声|和聲|和声编写|和声设计|和音|配唱|配唱制作人|人声|人聲|人声编辑|吉他|贝斯|貝斯|鼓|键盘|鍵盤|钢琴|鋼琴|弦乐|弦樂|管弦|指挥|指揮|萨克斯|小提琴|大提琴|出品人?|联合出品|音乐总监|艺人经纪|策划|宣发|發行|发行|统筹|統籌|封面|封面设计|文案|企划|企劃|经纪公司|經紀公司|版权|版權|词|曲|唱|OP|SP|原唱|翻唱|演唱|原曲|改编|改編|Lyrics|Composed|Written|Produced|Arranged|Mixed|Mastered|Programmed|Drums|Bass|Guitar|Piano|Strings|Backing|Vocal|Recording)/i;

/** 将康熙部首码位（U+2F00..U+2FD5，常见于酷狗 KRC 歌词）归一化为标准 CJK 汉字，保留中文全角标点 */
export function normalizeKangxiRadicals(text: string): string {
  return text.replace(/[\u2F00-\u2FD5]/g, (ch) => ch.normalize("NFKC"));
}

/** 是否为推广/版权/credits 元信息行 */
export function isMetaLyricLine(text: string): boolean {
  const t = normalizeKangxiRadicals(text).trim();
  if (!t || t === "//") return true;
  if (META_PATTERNS.some((p) => p.test(t))) return true;
  if (/^(Lyrics|Composed|Written|Produced|Arranged|Mixed|Mastered|Programmed)\s+by\b/i.test(t)) return true;
  return CREDIT_ROLE_RE.test(t) && /[：:]/.test(t);
}

/** 识别 KRC/QRC 首行 0 秒处的「歌手 - 歌名」标题横幅行 */
export function isZeroTimeTitleBanner(text: string, lineIndex: number, startMs: number, durMs?: number): boolean {
  if (lineIndex !== 0 || startMs > 600) return false;
  if (durMs === 0) return true;
  return /\s[-—–]\s/.test(text.trim());
}

function decodeBase64Utf8(b64: string): string {
  try {
    if (typeof Buffer !== "undefined") {
      return Buffer.from(b64, "base64").toString("utf8");
    }
    const bin = atob(b64);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return new TextDecoder("utf-8").decode(bytes);
  } catch {
    return "";
  }
}

function buildTransMap(tlyric?: string): Map<number, string> {
  const transMap = new Map<number, string>();
  if (!tlyric) return transMap;
  for (const line of tlyric.split(/\r?\n/)) {
    const stamps = [...line.matchAll(/\[(\d{2}):(\d{2})\.(\d{2,3})\]/g)];
    const text = line.replace(/\[(\d{2}):(\d{2})\.(\d{2,3})\]/g, "").trim();
    if (stamps.length === 0 || !text || text === "//") continue;
    for (const m of stamps) {
      const time = parseInt(m[1]) * 60 + parseInt(m[2]) + parseInt(m[3]) / (m[3].length === 3 ? 1000 : 100);
      transMap.set(time, text);
    }
  }
  return transMap;
}

function matchTrans(transMap: Map<number, string>, sec: number, tolerance = 0.65): string | undefined {
  let best: string | undefined;
  let bestDiff = tolerance;
  for (const [tTime, tText] of transMap) {
    const d = Math.abs(tTime - sec);
    if (d <= bestDiff) {
      bestDiff = d;
      best = tText;
    }
  }
  return best;
}

/**
 * 解析 LRC 文本为歌词行（含翻译合并、按时间排序与 [offset:±ms] 校准）。
 */
export function parseLRC(lrc: string, tlyric?: string): LyricLine[] {
  const offsetMatch = lrc.match(/\[offset:\s*([+-]?\d+)\s*\]/i);
  const offsetSec = offsetMatch
    ? Math.max(-15, Math.min(15, Number(offsetMatch[1]) / 1000))
    : 0;

  const transMap = buildTransMap(tlyric);
  const result: LyricLine[] = [];
  let timedLineIndex = 0;

  for (const line of lrc.split(/\r?\n/)) {
    const stamps = [...line.matchAll(/\[(\d{2}):(\d{2})\.(\d{2,3})\]/g)];
    if (stamps.length === 0) continue;
    const curIdx = timedLineIndex++;
    const raw = normalizeKangxiRadicals(
      line.replace(/\[(\d{2}):(\d{2})\.(\d{2,3})\]/g, "")
    ).trim();
    const parts = [...raw.matchAll(/<(\d{2}):(\d{2})\.(\d{2,3})>([^<]*)/g)];
    const text = raw.replace(/<\d{2}:\d{2}\.\d{2,3}>/g, "").trim();
    const timed = parts.map(([, min, sec, sub, word]) => ({
      time: Number(min) * 60 + Number(sec + "." + sub),
      text: word,
    }));
    const precise =
      stamps.length === 1 &&
      timed.length > 0 &&
      timed.map((x) => x.text).join("").trim() === text &&
      timed.every((x, i) => !i || x.time >= timed[i - 1].time);
    if (!text || isMetaLyricLine(text)) continue;

    for (const m of stamps) {
      const minutes = parseInt(m[1]);
      const seconds = parseInt(m[2]);
      const ms = parseInt(m[3]);
      const rawTime = minutes * 60 + seconds + ms / (m[3].length === 3 ? 1000 : 100);
      if (isZeroTimeTitleBanner(text, curIdx, rawTime * 1000)) continue;
      const time = Math.max(0, rawTime - offsetSec);
      const transText = matchTrans(transMap, rawTime, 0.55);
      const adjSyllables = precise
        ? timed.map((x, idx) => {
            const st = Math.max(0, x.time - offsetSec);
            const nextSt = timed[idx + 1] ? Math.max(st, timed[idx + 1].time - offsetSec) : undefined;
            return {
              time: st,
              ...(nextSt !== undefined ? { duration: Math.max(0.05, nextSt - st) } : {}),
              text: x.text,
            };
          })
        : undefined;
      result.push({
        time,
        text,
        ...(transText ? { transText } : {}),
        ...(adjSyllables ? { syllables: adjSyllables } : {}),
      });
    }
  }

  return result.sort((a, b) => a.time - b.time);
}

/**
 * 解析网易云 YRC 毫秒级真实逐字歌词：`[lineStartMs,lineDurMs](sylStartMs,sylDurMs,flag)text`。
 */
export function parseYRC(yrc: string, tlyric?: string): LyricLine[] {
  if (!yrc || !yrc.trim()) return [];
  const transMap = buildTransMap(tlyric);
  const result: LyricLine[] = [];
  let timedIdx = 0;

  for (const rawLine of yrc.split(/\r?\n/)) {
    const line = rawLine.trim();
    const header = line.match(/^\[(\d+),(\d+)\](.*)$/);
    if (!header) continue;
    const curIdx = timedIdx++;
    const lineStartMs = Number(header[1]);
    const lineDurMs = Number(header[2]);
    const body = header[3];

    const syllables: { time: number; duration?: number; text: string }[] = [];
    let full = "";
    for (const m of body.matchAll(/\((\d+),(\d+),\d+\)([^(]+)/g)) {
      const sMs = Number(m[1]);
      const dMs = Number(m[2]);
      const seg = normalizeKangxiRadicals(m[3]);
      if (!seg) continue;
      const absMs = sMs + 5 >= lineStartMs ? sMs : lineStartMs + sMs;
      syllables.push({
        time: Math.max(0, absMs / 1000),
        duration: Math.max(0.01, dMs / 1000),
        text: seg,
      });
      full += seg;
    }

    const text = full.trim();
    if (!text || isMetaLyricLine(text) || isZeroTimeTitleBanner(text, curIdx, lineStartMs, lineDurMs)) continue;
    const time = Math.max(0, lineStartMs / 1000);
    const endTime = Math.max(time, (lineStartMs + Math.max(0, lineDurMs)) / 1000);
    const transText = matchTrans(transMap, time, 0.55);
    result.push({
      time,
      endTime,
      text,
      ...(transText ? { transText } : {}),
      ...(syllables.length ? { syllables } : {}),
    });
  }

  return result.sort((a, b) => a.time - b.time);
}

/**
 * 解析酷狗解压后的 KRC 毫秒级真实逐字歌词：
 * `[lineStartMs,lineDurMs]<relStartMs,sylDurMs,0>字` + `[language:base64]` 双语逐行对齐 + 外部 `tlyric` 兜底。
 */
export function parseKRC(krc: string, fallbackTlyric?: string): LyricLine[] {
  if (!krc || !krc.trim()) return [];
  const offsetMatch = krc.match(/\[offset:\s*([+-]?\d+)\s*\]/i);
  const offsetMs = offsetMatch ? Math.max(-15_000, Math.min(15_000, Number(offsetMatch[1]))) : 0;

  // 提取内嵌 [language:base64] 中的翻译数组（type === 1，下标与原始带时间戳行 1:1 对应）
  let krcTransLines: string[] = [];
  const langMatch = krc.match(/\[language:([A-Za-z0-9+/=]+)\]/);
  if (langMatch) {
    try {
      const parsed = JSON.parse(decodeBase64Utf8(langMatch[1])) as {
        content?: { type?: number; lyricContent?: string[][] }[];
      };
      const transBlock = parsed?.content?.find((c) => c.type === 1 && Array.isArray(c.lyricContent));
      if (transBlock?.lyricContent) {
        krcTransLines = transBlock.lyricContent.map((row) =>
          Array.isArray(row) ? row.join("").trim() : ""
        );
      }
    } catch { /* ignore malformed language tag */ }
  }

  const fallbackMap = buildTransMap(fallbackTlyric);
  const result: LyricLine[] = [];
  let rawTimedIdx = 0;

  for (const rawLine of krc.split(/\r?\n/)) {
    const line = rawLine.replace(/^\uFEFF/, "").trim();
    const header = line.match(/^\[(\d+),(\d+)\](.*)$/);
    if (!header) continue;
    const idx = rawTimedIdx++;
    const rawStartMs = Number(header[1]);
    const lineDurMs = Number(header[2]);
    const body = header[3];

    if (rawStartMs === 0 && lineDurMs === 0) continue;

    const lineStartMs = Math.max(0, rawStartMs - offsetMs);
    const syllables: { time: number; duration?: number; text: string }[] = [];
    let full = "";

    for (const m of body.matchAll(/<(\d+),(\d+),\d+>([^<]*)/g)) {
      const relMs = Number(m[1]);
      const durMs = Number(m[2]);
      const seg = normalizeKangxiRadicals(m[3]);
      if (!seg) continue;
      const absMs = Math.max(0, rawStartMs + relMs - offsetMs);
      syllables.push({
        time: absMs / 1000,
        duration: Math.max(0.01, durMs / 1000),
        text: seg,
      });
      full += seg;
    }

    if (!full) {
      full = body.replace(/<\d+,\d+,\d+>/g, "");
    }

    const text = full.trim();
    if (!text || isMetaLyricLine(text) || isZeroTimeTitleBanner(text, idx, rawStartMs, lineDurMs)) {
      continue;
    }

    const time = lineStartMs / 1000;
    const endTime = Math.max(time, (lineStartMs + Math.max(0, lineDurMs)) / 1000);
    const embeddedTrans = krcTransLines[idx];
    const transText =
      (embeddedTrans && embeddedTrans !== "//" ? embeddedTrans : undefined) ??
      matchTrans(fallbackMap, rawStartMs / 1000, 0.75);

    result.push({
      time,
      endTime,
      text,
      ...(transText ? { transText } : {}),
      ...(syllables.length ? { syllables } : {}),
    });
  }

  return result.sort((a, b) => a.time - b.time);
}
