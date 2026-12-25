import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Compass,
  Headphones,
  ListMusic,
  ListPlus,
  Play,
  RotateCw,
  Shuffle,
  UserRound,
  WifiOff,
} from "lucide-react";
import { fetchCloudPlaylistDetail } from "@/lib/backend";
import { usePlayerStore } from "@/lib/store";
import { useToastStore } from "@/lib/toast-store";
import { playableSongs } from "@/lib/song-list";
import { durationLabel } from "@/lib/library-tracks";
import { shuffle } from "@/lib/roaming";
import { fallbackCover } from "@/lib/utils";
import { TrackTable } from "@/components/track-table";
import type { CloudPlaylistDetail } from "@/lib/types";

function resizePic(rawUrl?: string, size = 360): string {
  if (!rawUrl) return "";
  const url =
    rawUrl.startsWith("http://127.0.0.1:") || rawUrl.startsWith("http://localhost:")
      ? rawUrl
      : rawUrl.replace(/^http:/, "https:");
  return /^https:\/\/[^/]*\.music\.126\.net\//i.test(url) && !url.includes("?")
    ? `${url}?param=${size}y${size}`
    : url;
}

function formatPlayCount(count?: number): string {
  if (!count || !Number.isFinite(count) || count <= 0) return "";
  if (count >= 100_000_000) return `${(count / 100_000_000).toFixed(1).replace(/\.0$/, "")}亿`;
  if (count >= 10_000) return `${(count / 10_000).toFixed(1).replace(/\.0$/, "")}万`;
  return String(Math.floor(count));
}

export function CloudPlaylistView() {
  const summary = usePlayerStore((s) => s.activeCloudPlaylist);
  const blacklist = usePlayerStore((s) => s.blacklist);
  const playlists = usePlayerStore((s) => s.playlists);
  const playSong = usePlayerStore((s) => s.playSong);
  const createPlaylist = usePlayerStore((s) => s.createPlaylist);
  const addSongsToPlaylist = usePlayerStore((s) => s.addSongsToPlaylist);
  const navigate = usePlayerStore((s) => s.navigate);
  const showToast = useToastStore((s) => s.showToast);

  const [detail, setDetail] = useState<CloudPlaylistDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [descExpanded, setDescExpanded] = useState(false);
  const reqGenRef = useRef(0);

  const targetId = summary?.id?.trim() ?? "";

  const loadPlaylist = useCallback(
    (force = false) => {
      if (!targetId) return;
      const gen = ++reqGenRef.current;
      setLoading(true);
      setError(null);
      void fetchCloudPlaylistDetail(targetId, force)
        .then((res) => {
          if (gen !== reqGenRef.current) return;
          setDetail(res);
          setLoading(false);
        })
        .catch((err) => {
          if (gen !== reqGenRef.current) return;
          setError(err instanceof Error ? err.message : "云端歌单加载失败");
          setLoading(false);
        });
    },
    [targetId]
  );

  useEffect(() => {
    setDetail(null);
    setDescExpanded(false);
    loadPlaylist(false);
  }, [loadPlaylist]);

  const playableTracks = useMemo(
    () => playableSongs(detail?.tracks ?? [], blacklist),
    [detail?.tracks, blacklist]
  );
  const totalDur = useMemo(() => durationLabel(playableTracks), [playableTracks]);

  if (!summary || !targetId) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-[var(--text-muted)] gap-3 px-6">
        <ListMusic className="size-10 opacity-35" />
        <p className="text-sm">未选择云端歌单</p>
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

  const title = detail?.name || summary.name || "精选歌单";
  const creator = detail?.creator || summary.creator || "";
  const playCountStr = formatPlayCount(detail?.playCount || summary.playCount);
  const tags = (detail?.tags?.length ? detail.tags : summary.tags) ?? [];
  const description = (detail?.description || summary.description || "").trim();
  const coverRaw = detail?.coverUrl || summary.coverUrl || detail?.tracks?.[0]?.album?.picUrl || "";
  const coverUrl = resizePic(coverRaw, 380);
  const trackCountDisplay = detail ? playableTracks.length : summary.trackCount || 0;
  const savedPlaylist = playlists.find((p) => p.name === title.trim());

  const handlePlayAll = (doShuffle: boolean) => {
    if (!playableTracks.length) return;
    const queue = doShuffle ? shuffle(playableTracks) : playableTracks;
    void playSong(queue[0], queue, queue);
  };

  const handleSaveToLibrary = () => {
    if (!playableTracks.length) return;
    const cleanName = title.trim();
    const existing = usePlayerStore.getState().playlists.find((p) => p.name === cleanName);
    if (existing) {
      const added = addSongsToPlaylist(existing.id, playableTracks);
      showToast(
        added > 0
          ? `已补充 ${added} 首歌曲到「${existing.name}」`
          : `歌单「${existing.name}」已在我的歌单中`,
        "success"
      );
      return;
    }
    const created =
      createPlaylist(cleanName) ??
      createPlaylist(`${cleanName} (${Date.now().toString().slice(-4)})`);
    if (!created) return;
    const added = addSongsToPlaylist(created.id, playableTracks);
    showToast(`已收藏到我的歌单「${created.name}」共 ${added} 首歌曲`, "success");
  };

  return (
    <div className="relative h-full flex flex-col min-h-0 px-4 sm:px-6 pt-4 sm:pt-5 pb-2 gap-3.5 overflow-hidden">
      {/* 柔和封面顶部氛围光晕 */}
      {coverUrl && (
        <div className="pointer-events-none absolute inset-x-0 top-0 h-64 overflow-hidden opacity-26 dark:opacity-22">
          <img
            src={coverUrl}
            onError={fallbackCover}
            alt=""
            aria-hidden="true"
            className="w-full h-full object-cover blur-[88px] scale-125 saturate-150"
          />
          <div className="absolute inset-0 bg-gradient-to-b from-transparent via-[var(--stage-bg)]/70 to-[var(--stage-bg)]" />
        </div>
      )}

      {/* 歌单 Hero 头部（优先用摘要秒出框架） */}
      <section className="relative z-10 shrink-0 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/85 backdrop-blur-xl p-4 sm:p-5 shadow-xs">
        <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4 sm:gap-5">
          {/* 方形圆角封面 */}
          <div className="relative shrink-0">
            {coverUrl && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -inset-1.5 rounded-2xl overflow-hidden blur-md opacity-45 saturate-150"
              >
                <img src={coverUrl} onError={fallbackCover} alt="" className="w-full h-full object-cover" />
              </div>
            )}
            <div className="relative size-24 sm:size-28 rounded-2xl overflow-hidden bg-[var(--bg-elevated)] ring-1 ring-[var(--border-strong)] shadow-md">
              {coverUrl ? (
                <img
                  src={coverUrl}
                  onError={fallbackCover}
                  alt={title}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full grid place-items-center bg-[var(--accent-soft)] text-[var(--accent)]">
                  <ListMusic className="size-9 opacity-80" />
                </div>
              )}
            </div>
          </div>

          {/* 标题、创建者、播放量、标签胶囊、简介与操作栏 */}
          <div className="min-w-0 flex-1 w-full">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10.5px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)]">
                精选歌单
              </span>
              {playCountStr && (
                <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-secondary)] tabular-nums">
                  <Headphones className="size-3 opacity-75" />
                  {playCountStr}
                </span>
              )}
              {tags.slice(0, 5).map((tag) => (
                <span
                  key={tag}
                  className="text-[11px] px-2 py-0.5 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-secondary)]"
                >
                  #{tag}
                </span>
              ))}
            </div>

            <h1 className="mt-1.5 text-xl sm:text-2xl font-bold tracking-tight text-[var(--text-primary)] truncate">
              {title}
            </h1>

            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[var(--text-secondary)]">
              {creator && (
                <span className="inline-flex items-center gap-1 font-medium text-[var(--text-primary)]/90">
                  <UserRound className="size-3.5 text-[var(--accent)]" />
                  {creator}
                </span>
              )}
              {trackCountDisplay > 0 && (
                <span className="text-[var(--text-muted)] tabular-nums">
                  {creator ? "· " : ""}共 {trackCountDisplay} 首{totalDur ? ` · ${totalDur}` : ""}
                </span>
              )}
            </div>

            {description ? (
              <div className="mt-1.5">
                <p
                  className={`text-xs text-[var(--text-secondary)] leading-relaxed ${
                    descExpanded ? "max-h-24 overflow-y-auto pr-1 whitespace-pre-line" : "line-clamp-2"
                  }`}
                >
                  {description}
                </p>
                {description.length > 72 && (
                  <button
                    type="button"
                    onClick={() => setDescExpanded((v) => !v)}
                    className="mt-1 inline-flex items-center gap-0.5 text-[11px] font-medium text-[var(--accent)] hover:underline cursor-pointer"
                  >
                    {descExpanded ? (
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
            ) : null}

            {/* 操作栏 */}
            <div className="mt-3.5 flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!playableTracks.length}
                onClick={() => handlePlayAll(false)}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-[var(--accent)] text-[var(--accent-fg)] text-xs font-semibold hover:brightness-105 active:scale-[0.98] disabled:opacity-35 cursor-pointer transition-all shadow-sm"
              >
                <Play className="size-3.5 fill-current" />播放全部
              </button>
              <button
                type="button"
                disabled={!playableTracks.length}
                onClick={() => handlePlayAll(true)}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] hover:border-[var(--border-strong)] active:scale-[0.98] disabled:opacity-35 cursor-pointer transition-all"
              >
                <Shuffle className="size-3.5" />随机播放
              </button>
              <button
                type="button"
                disabled={!playableTracks.length}
                onClick={handleSaveToLibrary}
                className={`inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl border text-xs font-medium active:scale-[0.98] disabled:opacity-35 cursor-pointer transition-all ${
                  savedPlaylist
                    ? "bg-[var(--accent-soft)] border-[var(--accent)]/40 text-[var(--accent)]"
                    : "bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] hover:border-[var(--border-strong)]"
                }`}
              >
                {savedPlaylist ? <Check className="size-3.5" /> : <ListPlus className="size-3.5" />}
                {savedPlaylist ? "已收藏到我的歌单" : "收藏到我的歌单"}
              </button>
              <button
                type="button"
                title="刷新歌单详情"
                aria-label="刷新歌单详情"
                onClick={() => loadPlaylist(true)}
                className="size-9 rounded-xl grid place-items-center bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] hover:border-[var(--border-strong)] cursor-pointer transition-all"
              >
                <RotateCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* 歌单曲目列表 */}
      <div className="relative z-10 flex-1 min-h-0 flex flex-col">
        {loading && !detail ? (
          <div className="flex-1 space-y-2 py-1 overflow-hidden">
            {Array.from({ length: 7 }, (_, i) => (
              <div key={i} className="h-13 rounded-xl bg-[var(--bg-surface)] animate-pulse" />
            ))}
          </div>
        ) : error && !detail ? (
          <div className="flex-1 flex flex-col items-center justify-center text-[var(--text-muted)] gap-3">
            <WifiOff className="size-8 opacity-50" />
            <p className="text-sm">{error}</p>
            <button
              type="button"
              onClick={() => loadPlaylist(true)}
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
            >
              <RotateCw className="size-3.5" />重新加载
            </button>
          </div>
        ) : (
          <TrackTable
            songs={detail?.tracks ?? []}
            showSource={false}
            emptyText="该歌单暂无可播放曲目"
          />
        )}
      </div>
    </div>
  );
}
