import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Compass,
  Disc3,
  Globe,
  Loader2,
  Music2,
  Play,
  RotateCw,
  Shuffle,
  UserRound,
  WifiOff,
} from "lucide-react";
import { fetchAlbumDetail, fetchArtistDetail } from "@/lib/backend";
import { usePlayerStore } from "@/lib/store";
import { useToastStore } from "@/lib/toast-store";
import { playableSongs } from "@/lib/song-list";
import { shuffle } from "@/lib/roaming";
import { fallbackCover } from "@/lib/utils";
import { TrackTable } from "@/components/track-table";
import type { ArtistAlbumSummary, ArtistDetail } from "@/lib/types";

function resizePic(rawUrl?: string, size = 320): string {
  if (!rawUrl) return "";
  const url =
    rawUrl.startsWith("http://127.0.0.1:") || rawUrl.startsWith("http://localhost:")
      ? rawUrl
      : rawUrl.replace(/^http:/, "https:");
  return /^https:\/\/[^/]*\.music\.126\.net\//i.test(url) && !url.includes("?")
    ? `${url}?param=${size}y${size}`
    : url;
}

function formatAlbumYear(publishTime?: number): string {
  if (!publishTime || !Number.isFinite(publishTime) || publishTime <= 0) return "";
  const year = new Date(publishTime).getFullYear();
  return Number.isFinite(year) && year > 1900 ? String(year) : "";
}

type ArtistTab = "songs" | "albums";

export function ArtistView() {
  const activeArtist = usePlayerStore((s) => s.activeArtist);
  const blacklist = usePlayerStore((s) => s.blacklist);
  const playSong = usePlayerStore((s) => s.playSong);
  const navigate = usePlayerStore((s) => s.navigate);
  const showToast = useToastStore((s) => s.showToast);

  const [detail, setDetail] = useState<ArtistDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<ArtistTab>("songs");
  const [bioExpanded, setBioExpanded] = useState(false);
  const [playingAlbumId, setPlayingAlbumId] = useState<number | null>(null);
  const reqGenRef = useRef(0);

  const targetId = activeArtist?.id ?? 0;
  const targetName = activeArtist?.name?.trim() ?? "";

  const loadArtist = useCallback(() => {
    if (!targetId && !targetName) return;
    const gen = ++reqGenRef.current;
    setLoading(true);
    setError(null);
    void fetchArtistDetail({ id: targetId, name: targetName, picUrl: activeArtist?.picUrl })
      .then((res) => {
        if (gen !== reqGenRef.current) return;
        setDetail(res);
        setLoading(false);
      })
      .catch((err) => {
        if (gen !== reqGenRef.current) return;
        setError(err instanceof Error ? err.message : "歌手信息加载失败");
        setLoading(false);
      });
  }, [targetId, targetName, activeArtist?.picUrl]);

  useEffect(() => {
    setDetail(null);
    setTab("songs");
    setBioExpanded(false);
    loadArtist();
  }, [loadArtist]);

  const playableHotSongs = useMemo(
    () => playableSongs(detail?.hotSongs ?? [], blacklist),
    [detail?.hotSongs, blacklist]
  );

  if (!activeArtist || (!targetId && !targetName)) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-[var(--text-muted)] gap-3 px-6">
        <UserRound className="size-10 opacity-35" />
        <p className="text-sm">未指定要查看的歌手</p>
        <button
          type="button"
          onClick={() => navigate("discover")}
          className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
        >
          <Compass className="size-3.5" />返回发现音乐
        </button>
      </div>
    );
  }

  const displayName = detail?.name || targetName || "未知歌手";
  const portraitRaw = detail?.picUrl || activeArtist.picUrl || detail?.hotSongs?.[0]?.album?.picUrl || "";
  const portraitUrl = resizePic(portraitRaw, 360);
  const aliases = (detail?.alias ?? []).filter(Boolean);
  const briefDesc = detail?.briefDesc?.trim() ?? "";
  const singleCount = detail ? Math.max(detail.musicSize || 0, detail.hotSongs?.length || 0) : 0;
  const albumCount = detail ? Math.max(detail.albumSize || 0, detail.albums?.length || 0) : 0;
  const albums = detail?.albums ?? [];

  const handlePlayHot = (doShuffle: boolean) => {
    if (!playableHotSongs.length) return;
    const queue = doShuffle ? shuffle(playableHotSongs) : playableHotSongs;
    void playSong(queue[0], queue, queue);
  };

  const handleQuickPlayAlbum = async (alb: ArtistAlbumSummary, e: React.MouseEvent) => {
    e.stopPropagation();
    if (playingAlbumId === alb.id) return;
    setPlayingAlbumId(alb.id);
    try {
      const albDetail = await fetchAlbumDetail({
        id: alb.id,
        name: alb.name,
        artist: displayName,
        picUrl: alb.picUrl,
      });
      const valid = playableSongs(albDetail.songs ?? [], blacklist);
      if (!valid.length) {
        showToast("该专辑暂无可播放曲目", "warning");
        return;
      }
      await playSong(valid[0], valid, valid);
    } catch {
      showToast("获取专辑曲目失败，请稍后重试", "error");
    } finally {
      setPlayingAlbumId((cur) => (cur === alb.id ? null : cur));
    }
  };

  return (
    <div className="relative h-full flex flex-col min-h-0 px-4 sm:px-6 pt-4 sm:pt-5 pb-2 gap-3.5 overflow-hidden">
      {/* 柔和歌手写真顶部环境光晕 */}
      {portraitUrl && (
        <div className="pointer-events-none absolute inset-x-0 top-0 h-64 overflow-hidden opacity-26 dark:opacity-22">
          <img
            src={portraitUrl}
            onError={fallbackCover}
            alt=""
            aria-hidden="true"
            className="w-full h-full object-cover blur-[88px] scale-125 saturate-150"
          />
          <div className="absolute inset-0 bg-gradient-to-b from-transparent via-[var(--stage-bg)]/70 to-[var(--stage-bg)]" />
        </div>
      )}

      {/* 悬浮毛玻璃歌手 Hero 头部 */}
      <section className="relative z-10 shrink-0 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/85 backdrop-blur-xl p-4 sm:p-5 shadow-xs">
        <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4 sm:gap-5">
          {/* 左侧圆形歌手写真 + 环境柔光 */}
          <div className="relative shrink-0">
            {portraitUrl && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -inset-1.5 rounded-full overflow-hidden blur-md opacity-45 saturate-150"
              >
                <img src={portraitUrl} onError={fallbackCover} alt="" className="w-full h-full object-cover" />
              </div>
            )}
            <div className="relative size-22 sm:size-26 rounded-full overflow-hidden bg-[var(--bg-elevated)] ring-2 ring-[var(--border-strong)] shadow-md">
              {portraitUrl ? (
                <img
                  src={portraitUrl}
                  onError={fallbackCover}
                  alt={displayName}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full grid place-items-center bg-[var(--accent-soft)] text-[var(--accent)]">
                  <UserRound className="size-9 opacity-80" />
                </div>
              )}
            </div>
          </div>

          {/* 右侧元数据 + 简介 + 操作栏 */}
          <div className="min-w-0 flex-1 w-full">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[10.5px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)]">
                音乐人
              </span>
              {singleCount > 0 && (
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-secondary)] tabular-nums">
                  单曲 {singleCount}
                </span>
              )}
              {albumCount > 0 && (
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-secondary)] tabular-nums">
                  专辑 {albumCount}
                </span>
              )}
            </div>

            <div className="mt-1.5 flex flex-wrap items-baseline gap-x-2.5 gap-y-1 min-w-0">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[var(--text-primary)] truncate max-w-full">
                {displayName}
              </h1>
              {aliases.length > 0 && (
                <span className="text-xs text-[var(--text-muted)] truncate">
                  {aliases.slice(0, 3).join(" / ")}
                </span>
              )}
            </div>

            {briefDesc ? (
              <div className="mt-1.5">
                <p
                  className={`text-xs text-[var(--text-secondary)] leading-relaxed ${
                    bioExpanded ? "max-h-24 overflow-y-auto pr-1 whitespace-pre-line" : "line-clamp-2"
                  }`}
                >
                  {briefDesc}
                </p>
                {briefDesc.length > 72 && (
                  <button
                    type="button"
                    onClick={() => setBioExpanded((v) => !v)}
                    className="mt-1 inline-flex items-center gap-0.5 text-[11px] font-medium text-[var(--accent)] hover:underline cursor-pointer"
                  >
                    {bioExpanded ? (
                      <>
                        收起简介 <ChevronUp className="size-3" />
                      </>
                    ) : (
                      <>
                        展开简介 <ChevronDown className="size-3" />
                      </>
                    )}
                  </button>
                )}
              </div>
            ) : loading && !detail ? (
              <div className="mt-2 h-4 w-56 max-w-full rounded-md bg-[var(--bg-hover)] animate-pulse" />
            ) : null}

            {/* 操作栏 */}
            <div className="mt-3.5 flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!playableHotSongs.length}
                onClick={() => handlePlayHot(false)}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-[var(--accent)] text-[var(--accent-fg)] text-xs font-semibold hover:brightness-105 active:scale-[0.98] disabled:opacity-35 cursor-pointer transition-all shadow-sm"
              >
                <Play className="size-3.5 fill-current" />播放热门
              </button>
              <button
                type="button"
                disabled={!playableHotSongs.length}
                onClick={() => handlePlayHot(true)}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] hover:border-[var(--border-strong)] active:scale-[0.98] disabled:opacity-35 cursor-pointer transition-all"
              >
                <Shuffle className="size-3.5" />随机播放
              </button>
              <button
                type="button"
                onClick={() => navigate("search", { query: displayName })}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] hover:border-[var(--border-strong)] active:scale-[0.98] cursor-pointer transition-all"
              >
                <Globe className="size-3.5 text-[var(--accent)]" />全网搜索更多
              </button>
              <button
                type="button"
                title="刷新歌手主页"
                aria-label="刷新歌手主页"
                onClick={loadArtist}
                className="size-9 rounded-xl grid place-items-center bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] hover:border-[var(--border-strong)] cursor-pointer transition-all"
              >
                <RotateCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* 分段切换栏：热门单曲 | 代表专辑 */}
      <div className="relative z-10 flex items-center justify-between gap-3 shrink-0">
        <div
          role="tablist"
          aria-label="歌手作品分类"
          className="inline-flex items-center h-9 p-1 gap-1 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === "songs"}
            onClick={() => setTab("songs")}
            className={`h-7 px-3.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-all ${
              tab === "songs"
                ? "bg-[var(--accent)] text-[var(--accent-fg)] shadow-xs"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]/70"
            }`}
          >
            <Music2 className="size-3.5" />
            <span>热门单曲</span>
            {detail && (
              <span className="text-[11px] tabular-nums opacity-85">
                ({playableHotSongs.length})
              </span>
            )}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "albums"}
            onClick={() => setTab("albums")}
            className={`h-7 px-3.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-all ${
              tab === "albums"
                ? "bg-[var(--accent)] text-[var(--accent-fg)] shadow-xs"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]/70"
            }`}
          >
            <Disc3 className="size-3.5" />
            <span>代表专辑</span>
            {detail && (
              <span className="text-[11px] tabular-nums opacity-85">
                ({albums.length})
              </span>
            )}
          </button>
        </div>
      </div>

      {/* 主内容区 */}
      <div className="relative z-10 flex-1 min-h-0 flex flex-col">
        {loading && !detail ? (
          tab === "songs" ? (
            <div className="flex-1 space-y-2 py-1 overflow-hidden">
              {Array.from({ length: 7 }, (_, i) => (
                <div key={i} className="h-13 rounded-xl bg-[var(--bg-surface)] animate-pulse" />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4 py-1 overflow-hidden">
              {Array.from({ length: 10 }, (_, i) => (
                <div key={i} className="space-y-2">
                  <div className="aspect-square rounded-2xl bg-[var(--bg-surface)] animate-pulse" />
                  <div className="h-3.5 w-3/4 rounded bg-[var(--bg-surface)] animate-pulse" />
                  <div className="h-3 w-1/2 rounded bg-[var(--bg-surface)] animate-pulse" />
                </div>
              ))}
            </div>
          )
        ) : error && !detail ? (
          <div className="flex-1 flex flex-col items-center justify-center text-[var(--text-muted)] gap-3">
            <WifiOff className="size-8 opacity-50" />
            <p className="text-sm">{error}</p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={loadArtist}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
              >
                <RotateCw className="size-3.5" />重新加载
              </button>
              <button
                type="button"
                onClick={() => navigate("search", { query: displayName })}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-[var(--accent)] text-[var(--accent-fg)] text-xs font-semibold hover:brightness-105 cursor-pointer transition-all"
              >
                <Globe className="size-3.5" />全网搜索「{displayName}」
              </button>
            </div>
          </div>
        ) : tab === "songs" ? (
          <TrackTable
            songs={detail?.hotSongs ?? []}
            showSource
            emptyText="暂未收录该歌手的热门单曲，可点击上方「全网搜索更多」跨平台检索"
          />
        ) : albums.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center text-[var(--text-muted)] gap-2 py-12">
            <Disc3 className="size-10 opacity-30" />
            <p className="text-sm">暂无代表专辑数据</p>
          </div>
        ) : (
          <div className="flex-1 min-h-0 overflow-y-auto pr-1 pb-4">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
              {albums.map((alb) => {
                const year = formatAlbumYear(alb.publishTime);
                const metaParts = [
                  year,
                  alb.size && alb.size > 0 ? `${alb.size} 首` : "",
                  alb.subType || "",
                ].filter(Boolean);
                const isAlbumLoading = playingAlbumId === alb.id;

                return (
                  <div
                    key={`${alb.id}-${alb.name}`}
                    role="link"
                    tabIndex={0}
                    onClick={() =>
                      navigate("album", {
                        album: {
                          id: alb.id,
                          name: alb.name,
                          artist: displayName,
                          picUrl: alb.picUrl,
                        },
                      })
                    }
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        navigate("album", {
                          album: {
                            id: alb.id,
                            name: alb.name,
                            artist: displayName,
                            picUrl: alb.picUrl,
                          },
                        });
                      }
                    }}
                    className="group rounded-2xl p-2.5 border border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 hover:bg-[var(--bg-hover)] hover:border-[var(--border-strong)] transition-all duration-200 cursor-pointer flex flex-col"
                  >
                    <div className="relative aspect-square rounded-xl overflow-hidden bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shadow-xs">
                      {alb.picUrl ? (
                        <img
                          src={resizePic(alb.picUrl, 320)}
                          onError={fallbackCover}
                          alt={alb.name}
                          loading="lazy"
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300 ease-out"
                        />
                      ) : (
                        <div className="w-full h-full grid place-items-center text-[var(--text-muted)]">
                          <Disc3 className="size-8 opacity-40" />
                        </div>
                      )}
                      <button
                        type="button"
                        title={`播放专辑《${alb.name}》`}
                        aria-label={`播放专辑 ${alb.name}`}
                        onClick={(e) => void handleQuickPlayAlbum(alb, e)}
                        className={`absolute right-2.5 bottom-2.5 size-9 rounded-full bg-[var(--accent)] text-[var(--accent-fg)] grid place-items-center shadow-lg transition-all duration-200 cursor-pointer hover:scale-105 active:scale-95 ${
                          isAlbumLoading
                            ? "opacity-100 translate-y-0"
                            : "opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 focus-visible:opacity-100 focus-visible:translate-y-0"
                        }`}
                      >
                        {isAlbumLoading ? (
                          <Loader2 className="size-4 animate-spin" />
                        ) : (
                          <Play className="size-4 fill-current ml-0.5" />
                        )}
                      </button>
                    </div>

                    <h3
                      title={alb.name}
                      className="mt-2.5 text-[13px] font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent)] truncate transition-colors"
                    >
                      {alb.name}
                    </h3>
                    <p className="mt-0.5 text-[11.5px] text-[var(--text-muted)] truncate tabular-nums">
                      {metaParts.length > 0 ? metaParts.join(" · ") : "录音室专辑"}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
