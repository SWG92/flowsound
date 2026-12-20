"use client";

import type { Song, LyricLine, MusicPlatform } from "./types";
import { getSongUrl, getLyrics, searchSongs } from "./api";
import { logError } from "./logger";
import { sourceDelay } from "./source-speed";
import { isBlocked, type BlacklistEntry } from "./song-list";

const PLATFORMS_ORDER: MusicPlatform[] = ["netease", "qq", "kugou"];

// 不同平台的同名翻唱、现场版可能排在原版之前。音频和歌词都需要匹配歌名与歌手。
export function sameRecording(a: Song, b: Song) {
  const normalize = (s: string) => s.normalize("NFKC").replace(/\s+/g, "").toLowerCase();
  return !!a.name && !!b.name && normalize(a.name) === normalize(b.name) &&
    a.artists?.some((x) => x.name && b.artists?.some((y) => y.name && normalize(x.name) === normalize(y.name)));
}

// 仅在用户手动换源时预检。拿到地址不代表浏览器能解码，预检期间不卸载原音轨。
export function checkSource(url: string, signal: AbortSignal, getPosition: () => number): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const audio = new Audio();
    const finish = (ok: boolean) => {
      audio.onloadedmetadata = audio.onerror = null;
      signal.removeEventListener("abort", cancel);
      clearTimeout(timer);
      audio.removeAttribute("src");
      audio.load();
      resolve(ok);
    };
    const cancel = () => finish(false);
    const timer = setTimeout(cancel, 8000);
    signal.addEventListener("abort", cancel, { once: true });
    audio.preload = "metadata";
    audio.onerror = cancel;
    audio.onloadedmetadata = () => {
      const position = getPosition();
      finish(!Number.isFinite(audio.duration) || audio.duration > position);
    };
    audio.src = url;
  });
}

export interface ResolveContext {
  isStale: () => boolean;
  getBlacklist: () => readonly BlacklistEntry[];
}

export async function resolveAudio(
  song: Song,
  ctx: ResolveContext,
  freshUrl = false,
  target?: MusicPlatform,
  signal?: AbortSignal
): Promise<{ url: string; match: Song } | undefined | null> {
  const platform = song.platform || "netease";
  const stale = () => ctx.isStale() || !!signal?.aborted;
  let receivedResponse = false;

  // 手动指定平台严格遵守选择。自动模式给原平台动态领先时间，超时仍保留它参加竞速。
  const primary = async () => {
    try {
      const url = await getSongUrl(song.id, undefined, platform, song.platformId, freshUrl);
      receivedResponse = true;
      if (url && !stale()) return { url, match: song };
    } catch (error) { logError("源平台 URL 取址失败", { platform, error }); }
  };
  const pending = !target || target === platform ? primary() : undefined;
  if (pending) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const first = target ? await pending : await Promise.race([
      pending, new Promise<undefined>((done) => { timer = setTimeout(() => done(undefined), sourceDelay(platform)); }),
    ]);
    clearTimeout(timer);
    if (first || stale()) return first;
    if (target) return receivedResponse ? undefined : null;
  }

  const controller = new AbortController();
  const stop = () => controller.abort();
  signal?.addEventListener("abort", stop, { once: true });
  const alternatives = PLATFORMS_ORDER.filter((other) => other !== platform && (!target || target === other));
  try {
    const races = alternatives.map(async (other): Promise<{ url: string; match: Song }> => {
      const query = other !== "netease" ? song.name : `${song.name} ${song.artists?.[0]?.name || ""}`.trim();
      const { songs } = await searchSongs(query, 1, 10, other, controller.signal);
      receivedResponse = true;
      if (stale() || controller.signal.aborted) throw new Error("已取消");
      const blocked = ctx.getBlacklist();
      const match = songs.find((candidate) => candidate.fee !== 1 && !isBlocked(candidate, blocked)
        && sameRecording(song, candidate)
        && (!song.duration || !candidate.duration || Math.abs(song.duration - candidate.duration) <= 12000));
      if (!match) throw new Error("无匹配版本");
      const url = await getSongUrl(match.id, undefined, other, match.platformId, freshUrl);
      if (!url || stale()) throw new Error("无可用地址");
      return { url, match: { ...match, platform: other } };
    });
    if (pending) {
      races.push(pending.then((result) => {
        if (!result) throw new Error("原平台无地址");
        return result;
      }));
    }
    return await Promise.any(races);
  } catch {
    if (stale()) return;
  } finally {
    stop();
    signal?.removeEventListener("abort", stop);
  }
  // 空地址可以自动跳过。所有平台均请求失败时停止，不对整张队列逐首发请求。
  return receivedResponse ? undefined : null;
}

// 歌词在音频就绪后独立加载。用此次播放对象判断归属，重播同曲也不会串入旧请求。
export async function resolveLyrics(
  song: Song,
  match: Song,
  isActive: () => boolean
): Promise<LyricLine[] | null> {
  const platform = match.platform || "netease";
  let lyrics: LyricLine[] = [];
  try {
    lyrics = await getLyrics(match.id, platform, match.platformId);
  } catch (error) { logError("歌词获取失败", { platform, error }); }

  for (const other of PLATFORMS_ORDER) {
    if (!isActive() || lyrics.length || !song.name) break;
    if (other === platform) continue;
    try {
      const { songs } = await searchSongs(song.name, 1, 10, other);
      if (!isActive()) return null;
      const candidate = songs.find((s) => sameRecording(song, s));
      if (candidate) lyrics = await getLyrics(candidate.id, other, candidate.platformId);
    } catch { /* 继续尝试下一平台 */ }
  }
  return isActive() ? lyrics : null;
}
