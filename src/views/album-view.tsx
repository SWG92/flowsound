import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Building2,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  Compass,
  Disc3,
  ListPlus,
  Play,
  RotateCw,
  Shuffle,
  UserRound,
  WifiOff,
} from "lucide-react";
import { fetchAlbumDetail } from "@/lib/backend";
import { usePlayerStore } from "@/lib/store";
import { useToastStore } from "@/lib/toast-store";
import { playableSongs } from "@/lib/song-list";
import { durationLabel } from "@/lib/library-tracks";
import { shuffle } from "@/lib/roaming";
import { fallbackCover } from "@/lib/utils";
import { TrackTable } from "@/components/track-table";
import type { AlbumDetail } from "@/lib/types";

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

function formatReleaseDate(ts?: number): string {
  if (!ts || !Number.isFinite(ts) || ts <= 0) return "";
  const d = new Date(ts);
  const y = d.getFullYear();
  if (!Number.isFinite(y) || y < 1900) return "";
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function AlbumView() {
  const activeAlbum = usePlayerStore((s) => s.activeAlbum);
  const blacklist = usePlayerStore((s) => s.blacklist);
  const playlists = usePlayerStore((s) => s.playlists);
  const playSong = usePlayerStore((s) => s.playSong);
  const createPlaylist = usePlayerStore((s) => s.createPlaylist);
  const addSongsToPlaylist = usePlayerStore((s) => s.addSongsToPlaylist);
  const navigate = usePlayerStore((s) => s.navigate);
  const showToast = useToastStore((s) => s.showToast);

  const [detail, setDetail] = useState<AlbumDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [descExpanded, setDescExpanded] = useState(false);
  const reqGenRef = useRef(0);

  const targetId = activeAlbum?.id ?? 0;
  const targetName = activeAlbum?.name?.trim() ?? "";
  const targetArtist = activeAlbum?.artist?.trim() ?? "";

  const loadAlbum = useCallback(() => {
    if (!targetId && !targetName) return;
    const gen = ++reqGenRef.current;
    setLoading(true);
    setError(null);
    void fetchAlbumDetail({
      id: targetId,
      name: targetName,
      artist: targetArtist,
      picUrl: activeAlbum?.picUrl,
    })
      .then((res) => {
        if (gen !== reqGenRef.current) return;
        setDetail(res);
        setLoading(false);
      })
      .catch((err) => {
        if (gen !== reqGenRef.current) return;
        setError(err instanceof Error ? err.message : "专辑详情加载失败");
        setLoading(false);
      });
  }, [targetId, targetName, targetArtist, activeAlbum?.picUrl]);

  useEffect(() => {
    setDetail(null);
    setDescExpanded(false);
    loadAlbum();
  }, [loadAlbum]);

  const playableTracks = useMemo(
    () => playableSongs(detail?.songs ?? [], blacklist),
    [detail?.songs, blacklist]
  );
  const totalDur = useMemo(() => durationLabel(playableTracks), [playableTracks]);

  if (!activeAlbum || (!targetId && !targetName)) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-[var(--text-muted)] gap-3 px-6">
        <Disc3 className="size-10 opacity-35" />
        <p className="text-sm">未指定要查看的专辑</p>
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

  const albumTitle = detail?.name || targetName || "未知专辑";
  const artistName = detail?.artistName || targetArtist || detail?.songs?.[0]?.artists?.[0]?.name || "";
  const artistId = detail?.artistId || 0;
  const coverRaw = detail?.picUrl || activeAlbum.picUrl || detail?.songs?.[0]?.album?.picUrl || "";
  const coverUrl = resizePic(coverRaw, 380);
  const releaseDate = formatReleaseDate(detail?.publishTime);
  const company = detail?.company?.trim() ?? "";
  const subType = detail?.subType?.trim() || "专辑";
  const description = detail?.description?.trim() ?? "";
  const savedPlaylist = playlists.find((p) => p.name === albumTitle.trim());

  const handlePlayAlbum = (doShuffle: boolean) => {
    if (!playableTracks.length) return;
    const queue = doShuffle ? shuffle(playableTracks) : playableTracks;
    void playSong(queue[0], queue, queue);
  };

  const handleSaveAsPlaylist = () => {
    if (!playableTracks.length) return;
    const cleanName = albumTitle.trim();
    const existing = usePlayerStore.getState().playlists.find((p) => p.name === cleanName);
    if (existing) {
      const added = addSongsToPlaylist(existing.id, playableTracks);
      showToast(
        added > 0
          ? `已补充 ${added} 首曲目到歌单「${existing.name}」`
          : `专辑已在你的歌单「${existing.name}」中`,
        "success"
      );
      return;
    }
    const created =
      createPlaylist(cleanName) ??
      createPlaylist(`${cleanName} (${Date.now().toString().slice(-4)})`);
    if (!created) return;
    const added = addSongsToPlaylist(created.id, playableTracks);
    showToast(`已收藏为歌单「${created.name}」共 ${added} 首歌曲`, "success");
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

      {/* 录音室级专辑 Hero 头部 */}
      <section className="relative z-10 shrink-0 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/85 backdrop-blur-xl p-4 sm:p-5 shadow-xs">
        <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4 sm:gap-5">
          {/* 高清方形圆角专辑封面 + 柔和光晕 */}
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
                  alt={albumTitle}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full grid place-items-center bg-[var(--accent-soft)] text-[var(--accent)]">
                  <Disc3 className="size-9 opacity-80" />
                </div>
              )}
            </div>
          </div>

          {/* 专辑标题、歌手、发行元数据与文案 */}
          <div className="min-w-0 flex-1 w-full">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[10.5px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)]">
                {subType}
              </span>
              {company && (
                <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-secondary)] max-w-[220px] truncate">
                  <Building2 className="size-3 shrink-0 opacity-70" />
                  <span className="truncate">{company}</span>
                </span>
              )}
              {releaseDate && (
                <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-secondary)] tabular-nums">
                  <Calendar className="size-3 shrink-0 opacity-70" />
                  {releaseDate}
                </span>
              )}
            </div>

            <h1 className="mt-1.5 text-xl sm:text-2xl font-bold tracking-tight text-[var(--text-primary)] truncate">
              {albumTitle}
            </h1>

            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[var(--text-secondary)]">
              {artistName && (
                <button
                  type="button"
                  title={`查看歌手：${artistName}`}
                  onClick={() =>
                    navigate("artist", {
                      artist: { id: artistId, name: artistName.trim() },
                    })
                  }
                  className="inline-flex items-center gap-1 font-medium text-[var(--text-primary)] hover:text-[var(--accent)] hover:underline underline-offset-2 cursor-pointer transition-colors"
                >
                  <UserRound className="size-3.5 text-[var(--accent)]" />
                  <span>{artistName}</span>
                </button>
              )}
              {playableTracks.length > 0 && (
                <span className="text-[var(--text-muted)] tabular-nums">
                  {artistName ? "· " : ""}共 {playableTracks.length} 首{totalDur ? ` · ${totalDur}` : ""}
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
                        收起文案 <ChevronUp className="size-3" />
                      </>
                    ) : (
                      <>
                        展开文案 <ChevronDown className="size-3" />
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
                onClick={() => handlePlayAlbum(false)}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-[var(--accent)] text-[var(--accent-fg)] text-xs font-semibold hover:brightness-105 active:scale-[0.98] disabled:opacity-35 cursor-pointer transition-all shadow-sm"
              >
                <Play className="size-3.5 fill-current" />播放专辑
              </button>
              <button
                type="button"
                disabled={!playableTracks.length}
                onClick={() => handlePlayAlbum(true)}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] hover:border-[var(--border-strong)] active:scale-[0.98] disabled:opacity-35 cursor-pointer transition-all"
              >
                <Shuffle className="size-3.5" />随机播放
              </button>
              <button
                type="button"
                disabled={!playableTracks.length}
                onClick={handleSaveAsPlaylist}
                className={`inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl border text-xs font-medium active:scale-[0.98] disabled:opacity-35 cursor-pointer transition-all ${
                  savedPlaylist
                    ? "bg-[var(--accent-soft)] border-[var(--accent)]/40 text-[var(--accent)]"
                    : "bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] hover:border-[var(--border-strong)]"
                }`}
              >
                {savedPlaylist ? <Check className="size-3.5" /> : <ListPlus className="size-3.5" />}
                {savedPlaylist ? "已收藏为歌单" : "收藏为歌单"}
              </button>
              <button
                type="button"
                title="刷新专辑详情"
                aria-label="刷新专辑详情"
                onClick={loadAlbum}
                className="size-9 rounded-xl grid place-items-center bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] hover:border-[var(--border-strong)] cursor-pointer transition-all"
              >
                <RotateCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* 专辑曲目表 */}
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
              onClick={loadAlbum}
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
            >
              <RotateCw className="size-3.5" />重新加载
            </button>
          </div>
        ) : (
          <TrackTable
            songs={detail?.songs ?? []}
            showSource={false}
            emptyText="暂未获取到该专辑的可播放曲目"
          />
        )}
      </div>
    </div>
  );
}
