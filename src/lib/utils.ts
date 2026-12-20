import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"
import type { Song } from "./types"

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
  if (url.startsWith("http://127.0.0.1:") || url.startsWith("http://localhost:")) return url;
  return url.replace(/^http:/, "https:");
}

/** 网易云支持按尺寸裁剪，其他来源保留原始查询参数和签名。 */
export function coverImage(song: Song | undefined, size: number): string {
  const url = getCoverUrl(song);
  if (!url) return "/icon-192.svg";
  return /^https:\/\/[^/]*\.music\.126\.net\//i.test(url) && !url.includes("?")
    ? `${url}?param=${size}y${size}` : url;
}

export function fallbackCover(event: React.SyntheticEvent<HTMLImageElement>) {
  const img = event.currentTarget;
  if (img.getAttribute("src") !== "/icon-192.svg") img.src = "/icon-192.svg";
}
