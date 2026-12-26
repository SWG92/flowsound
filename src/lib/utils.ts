import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"
import type { Song } from "./types"

let coverProxyBase = "";

const ALLOWED_COVER_HOSTS = [
  "music.126.net",
  "y.gtimg.cn",
  "y.qq.com",
  "kugou.com",
  "hdslb.com",
  "kuwo.cn",
  "kwcdn.kuwo.cn",
  "migu.cn",
  "douyinpic.com",
  "byteimg.com",
] as const;

export function setCoverProxyBase(base: string) {
  coverProxyBase = base.trim().replace(/\/+$/, "");
}

export function getCoverProxyBase(): string {
  return coverProxyBase;
}

export function quantizeCoverSize(size: number): 160 | 320 | 540 {
  if (!Number.isFinite(size) || size <= 160) return 160;
  if (size <= 360) return 320;
  return 540;
}

function isLocalOrInlineUrl(url: string): boolean {
  return (
    url.startsWith("/") ||
    url.startsWith("data:") ||
    url.startsWith("blob:") ||
    url.startsWith("http://127.0.0.1:") ||
    url.startsWith("http://localhost:")
  );
}

function isAllowedCoverProxyUrl(url: string): boolean {
  if (!url.startsWith("https://")) return false;
  try {
    const parsed = new URL(url);
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    return ALLOWED_COVER_HOSTS.some((d) => host === d || host.endsWith(`.${d}`));
  } catch {
    return false;
  }
}

/** 按平台规整封面 CDN 主机与 WebP 尺寸档位，消除多域名冷握手与大图传输。 */
export function optimizeCoverUrl(rawUrl: string, size = 160): string {
  const input = (rawUrl || "").trim();
  if (!input) return "";
  if (isLocalOrInlineUrl(input)) return input;
  const normalized = input.startsWith("//")
    ? `https:${input}`
    : input.replace(/^http:\/\//i, "https://");
  const tier = quantizeCoverSize(size);

  // 网易云：统一收敛至 p1.music.126.net 连接池并输出 WebP 缩略图
  if (/^https:\/\/[^/]*\.music\.126\.net\//i.test(normalized)) {
    const base = normalized
      .replace(/^https:\/\/p\d+\.music\.126\.net\//i, "https://p1.music.126.net/")
      .split("?")[0];
    return `${base}?imageView&thumbnail=${tier}y${tier}&type=webp`;
  }

  // QQ 音乐：避开慢速 y.qq.com，统一使用 y.gtimg.cn 与标准档位
  if (/^https:\/\/(?:y\.qq\.com|y\.gtimg\.cn)\/music\/photo_new\//i.test(normalized)) {
    const qqSize = tier === 160 ? 150 : tier === 320 ? 300 : 500;
    return normalized
      .replace(/^https:\/\/y\.qq\.com\/music\/photo_new\//i, "https://y.gtimg.cn/music/photo_new/")
      .replace(/T002R\d+x\d+M000/i, `T002R${qqSize}x${qqSize}M000`);
  }

  // B 站：裁剪为 WebP（原图常超 400KB，WebP 160px 仅约 6KB）
  if (/^https:\/\/[^/]*\.hdslb\.com\//i.test(normalized)) {
    const withoutAt = normalized.replace(/@[^/?#]+(?=[?#]|$)/, "");
    const qIdx = withoutAt.search(/[?#]/);
    if (qIdx >= 0) {
      return `${withoutAt.slice(0, qIdx)}@${tier}w_${tier}h_1c.webp${withoutAt.slice(qIdx)}`;
    }
    return `${withoutAt}@${tier}w_${tier}h_1c.webp`;
  }

  // 酷狗：替换模板占位或历史尺寸路径
  if (/^https:\/\/[^/]*\.kugou\.com\//i.test(normalized)) {
    const kgSize = tier === 160 ? 150 : tier === 320 ? 240 : 400;
    return normalized
      .replace(/\{size\}/g, String(kgSize))
      .replace(/\/stdmusic\/\d+\//i, `/stdmusic/${kgSize}/`);
  }

  // 酷我：按 120 / 300 / 500 档位请求封面
  if (/^https:\/\/[^/]*(?:\.kwcdn)?\.kuwo\.cn\//i.test(normalized)) {
    const kwSize = tier === 160 ? 120 : tier === 320 ? 300 : 500;
    return normalized.replace(/\/albumcover\/\d+\//i, `/albumcover/${kwSize}/`);
  }

  return normalized;
}

/** 获取优化后的封面 URL；桌面端自动通过本地代理走 L1 内存 + L2 磁盘持久缓存。 */
export function resizeCoverUrl(rawUrl?: string, size = 160): string {
  if (!rawUrl) return "";
  const optimized = optimizeCoverUrl(rawUrl, size);
  if (!optimized) return "";
  if (coverProxyBase && isAllowedCoverProxyUrl(optimized)) {
    return `${coverProxyBase}/proxy/cover?url=${encodeURIComponent(optimized)}`;
  }
  return optimized;
}

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/**
 * 获取歌曲封面 URL。
 * 只用专辑封面，不使用歌手头像（大部分是默认灰图，会导致所有封面看起来一样）。
 * 同时强制升级 HTTP → HTTPS。
 */
export function getCoverUrl(song: Song | null | undefined): string {
  if (!song) return "";
  const url = song.album?.picUrl || "";
  if (isLocalOrInlineUrl(url)) return url;
  if (url.startsWith("//")) return `https:${url}`;
  return url.replace(/^http:\/\//i, "https://");
}

/** 统一封面规整与桌面端代理缓存入口。 */
export function coverImage(song: Song | undefined, size: number): string {
  return resizeCoverUrl(getCoverUrl(song), size) || "/icon-192.svg";
}

export function fallbackCover(event: React.SyntheticEvent<HTMLImageElement>) {
  const img = event.currentTarget;
  if (img.getAttribute("src") !== "/icon-192.svg") img.src = "/icon-192.svg";
}
