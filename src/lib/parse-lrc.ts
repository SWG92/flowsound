import type { LyricLine } from "./types";

// 网易云 LRC 末尾自带的推广/版权元信息行（带时间戳，会被误解析成歌词）。
// 精确匹配这些固定文案，避免误伤含相同词的正常歌词
const META_PATTERNS = [
  /^网易云音乐特别企划/,
  /^本歌曲来自/,
  /^本歌曲出自/,
  /^纯音乐，请欣赏$/,
  /^纯音乐,请欣赏$/,
];

// 制作人员名单（credits）的角色词：网易云 LRC 结尾常附整块制作名单，
// 如"编曲：赵建飞 / 和声编写：曾婕Joey.Z / 人声录音棚：3RD Harmonic Music"，
// 全部带时间戳，歌快结束时会逐行滚出。规则：角色词开头 + 行内含冒号
const CREDIT_ROLE_RE =
  /^(作词|作詞|作曲|填词|填詞|编曲|編曲|制作|製作|监制|監製|混音|母带|母帶|录音|錄音|和声|和聲|和音|配唱|人声|人聲|吉他|贝斯|貝斯|鼓|键盘|鍵盤|钢琴|鋼琴|弦乐|弦樂|管弦|指挥|指揮|萨克斯|小提琴|大提琴|出品|联合出品|策划|宣发|發行|发行|统筹|統籌|封面|文案|企划|企劃|经纪公司|經紀公司|版权|版權|OP|SP|原唱|翻唱|演唱|原曲|改编|改編|Lyrics|Composed|Written|Produced|Arranged|Mixed|Mastered|Programmed|Drums|Bass|Guitar|Piano|Strings|Backing)/i;

/** 是否为网易云 LRC 中的推广/版权/credits 元信息行 */
function isMetaLine(text: string): boolean {
  const t = text.trim();
  if (META_PATTERNS.some((p) => p.test(t))) return true;
  // 英文 credits："Lyrics by ..."、"Composed by ..."
  if (/^(Lyrics|Composed|Written|Produced|Arranged|Mixed|Mastered|Programmed)\s+by\b/i.test(t)) return true;
  // 中文 credits：角色词开头 + 行内含冒号（如"编曲：赵建飞"）
  return CREDIT_ROLE_RE.test(t) && /[：:]/.test(t);
}

/**
 * 解析 LRC 文本为歌词行（含翻译合并、按时间排序）。
 * 过滤网易云 LRC 末尾的"网易云音乐特别企划"/"本歌曲来自【网易音乐人】"等
 * 推广元信息行——它们带时间戳，不滤会在歌曲临近结束时被当作歌词高亮显示。
 */
export function parseLRC(lrc: string, tlyric?: string): LyricLine[] {
  const offsetMatch = lrc.match(/\[offset:\s*([+-]?\d+)\s*\]/i);
  const offsetSec = offsetMatch
    ? Math.max(-15, Math.min(15, Number(offsetMatch[1]) / 1000))
    : 0;

  const transMap = new Map<number, string>();
  if (tlyric) {
    for (const line of tlyric.split("\n")) {
      // 翻译行同样可能一行多时间戳
      const stamps = [...line.matchAll(/\[(\d{2}):(\d{2})\.(\d{2,3})\]/g)];
      const text = line.replace(/\[(\d{2}):(\d{2})\.(\d{2,3})\]/g, "").trim();
      if (stamps.length === 0 || !text) continue;
      for (const m of stamps) {
        const minutes = parseInt(m[1]);
        const seconds = parseInt(m[2]);
        const ms = parseInt(m[3]);
        const time = minutes * 60 + seconds + ms / (m[3].length === 3 ? 1000 : 100);
        transMap.set(time, text);
      }
    }
  }

  const result: LyricLine[] = [];
  for (const line of lrc.split("\n")) {
    // 一行可携带多个时间戳（QQ 音乐导出格式：[00:01.00][00:05.00]同一句）——
    // 必须逐个展开，否则第二个时间点起的歌词整段丢失
    const stamps = [...line.matchAll(/\[(\d{2}):(\d{2})\.(\d{2,3})\]/g)];
    if (stamps.length === 0) continue;
    const raw = line.replace(/\[(\d{2}):(\d{2})\.(\d{2,3})\]/g, "").trim();
    const parts = [...raw.matchAll(/<(\d{2}):(\d{2})\.(\d{2,3})>([^<]*)/g)];
    const text = raw.replace(/<\d{2}:\d{2}\.\d{2,3}>/g, "").trim();
    const timed = parts.map(([, min, sec, sub, word]) => ({
      time: Number(min) * 60 + Number(sec + "." + sub), text: word,
    }));
    const precise = stamps.length === 1 && timed.length && timed.map(x => x.text).join("").trim() === text
      && timed.every((x, i) => !i || x.time >= timed[i - 1].time);
    if (!text || isMetaLine(text)) continue;
    for (const m of stamps) {
      const minutes = parseInt(m[1]);
      const seconds = parseInt(m[2]);
      const ms = parseInt(m[3]);
      const rawTime = minutes * 60 + seconds + ms / (m[3].length === 3 ? 1000 : 100);
      const time = Math.max(0, rawTime - offsetSec);
      let transText: string | undefined;
      for (const [tTime, tText] of transMap) {
        if (Math.abs(tTime - rawTime) < 0.5) {
          transText = tText;
          break;
        }
      }
      const adjSyllables = precise
        ? timed.map((x) => ({ time: Math.max(0, x.time - offsetSec), text: x.text }))
        : undefined;
      result.push({ time, text, transText, ...(adjSyllables && { syllables: adjSyllables }) });
    }
  }

  return result.sort((a, b) => a.time - b.time);
}

/**
 * 解析网易云 YRC 毫秒级真实逐字歌词：`[lineStartMs,lineDurMs](sylStartMs,sylDurMs,flag)text`。
 * 兼容音节起点为绝对毫秒（网易云现网格式）或相对行起点毫秒两种形态。
 */
export function parseYRC(yrc: string, tlyric?: string): LyricLine[] {
  if (!yrc || !yrc.trim()) return [];
  const transMap = new Map<number, string>();
  if (tlyric) {
    for (const line of tlyric.split("\n")) {
      const stamps = [...line.matchAll(/\[(\d{2}):(\d{2})\.(\d{2,3})\]/g)];
      const text = line.replace(/\[(\d{2}):(\d{2})\.(\d{2,3})\]/g, "").trim();
      if (stamps.length === 0 || !text) continue;
      for (const m of stamps) {
        const time = parseInt(m[1]) * 60 + parseInt(m[2]) + parseInt(m[3]) / (m[3].length === 3 ? 1000 : 100);
        transMap.set(time, text);
      }
    }
  }

  const result: LyricLine[] = [];
  for (const rawLine of yrc.split("\n")) {
    const line = rawLine.trim();
    const header = line.match(/^\[(\d+),(\d+)\](.*)$/);
    if (!header) continue;
    const lineStartMs = Number(header[1]);
    const lineDurMs = Number(header[2]);
    const body = header[3];

    const syllables: { time: number; duration?: number; text: string }[] = [];
    let full = "";
    for (const m of body.matchAll(/\((\d+),(\d+),\d+\)([^(]+)/g)) {
      const sMs = Number(m[1]);
      const dMs = Number(m[2]);
      const seg = m[3];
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
    if (!text || text === "//" || isMetaLine(text)) continue;
    const time = Math.max(0, lineStartMs / 1000);
    const endTime = Math.max(time, (lineStartMs + Math.max(0, lineDurMs)) / 1000);
    let transText: string | undefined;
    for (const [tTime, tText] of transMap) {
      if (Math.abs(tTime - time) <= 0.55) {
        transText = tText;
        break;
      }
    }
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
