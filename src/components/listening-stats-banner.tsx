import { useMemo } from "react";
import { Flame, Headphones, Music2, Play, UserRound } from "lucide-react";
import { usePlayerStore } from "@/lib/store";
import { computeListeningStats } from "@/lib/listening-stats";
import { coverImage, fallbackCover } from "@/lib/utils";

export function ListeningStatsBanner() {
  const history = usePlayerStore((s) => s.playHistory);
  const counts = usePlayerStore((s) => s.playCounts);
  const favorites = usePlayerStore((s) => s.favoriteSongs);
  const playSong = usePlayerStore((s) => s.playSong);
  const navigate = usePlayerStore((s) => s.navigate);

  const stats = useMemo(
    () => computeListeningStats(history, counts, favorites),
    [history, counts, favorites]
  );

  if (history.length === 0 && stats.totalPlays === 0) return null;

  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 shrink-0">
      {/* 累计聆听 */}
      <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 flex items-center gap-3 min-w-0">
        <span className="size-10 rounded-xl bg-[var(--accent-soft)] text-[var(--accent)] grid place-items-center shrink-0">
          <Headphones className="size-4.5" />
        </span>
        <div className="min-w-0">
          <p className="text-[11px] text-[var(--text-muted)]">累计聆听</p>
          <p className="text-lg font-bold tracking-tight tabular-nums leading-tight text-[var(--text-primary)]">
            {stats.totalPlays}
            <span className="text-xs font-medium text-[var(--text-secondary)] ml-1">次</span>
          </p>
          <p className="text-[11px] text-[var(--text-secondary)] tabular-nums truncate">
            {stats.uniqueTracks} 首曲目
            {stats.totalMinutes > 0 ? ` · 约 ${stats.totalMinutes} 分钟` : ""}
          </p>
        </div>
      </div>

      {/* 最常听歌手 Top 3 */}
      <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 flex flex-col justify-center gap-2 min-w-0">
        <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
          <UserRound className="size-3" />
          <span>最常听歌手</span>
        </div>
        {stats.topArtists.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {stats.topArtists.map((a) => (
              <button
                key={`${a.name}-${a.id}`}
                type="button"
                onClick={() =>
                  navigate("artist", {
                    artist: {
                      id: a.id,
                      name: a.name,
                      picUrl: a.picUrl,
                    },
                  })
                }
                className="inline-flex items-center gap-1 h-7 px-2.5 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] text-xs font-medium text-[var(--text-primary)] cursor-pointer transition-colors max-w-full"
              >
                <span className="truncate max-w-[96px]">{a.name}</span>
                <span className="text-[10px] tabular-nums text-[var(--text-muted)]">{a.plays}</span>
              </button>
            ))}
          </div>
        ) : (
          <p className="text-xs text-[var(--text-muted)]">暂无歌手统计</p>
        )}
      </div>

      {/* 循环最多单曲 */}
      <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 flex items-center justify-between gap-2.5 min-w-0">
        {stats.topTrack ? (
          <>
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <div className="size-10 rounded-xl overflow-hidden bg-[var(--bg-elevated)] border border-[var(--border-subtle)] grid place-items-center shrink-0">
                {stats.topTrack.song.album?.picUrl ? (
                  <img
                    src={
                      stats.topTrack.song.platform === "local"
                        ? stats.topTrack.song.album.picUrl
                        : coverImage(stats.topTrack.song, 160)
                    }
                    onError={fallbackCover}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <Music2 className="size-4 text-[var(--text-muted)]" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
                  <Flame className="size-3 text-[var(--accent)]" />
                  <span>单曲循环最多</span>
                  <span className="tabular-nums text-[var(--accent)] font-medium ml-0.5">
                    {stats.topTrack.plays} 次
                  </span>
                </div>
                <p className="text-xs font-semibold truncate text-[var(--text-primary)] mt-0.5">
                  {stats.topTrack.song.name}
                </p>
              </div>
            </div>
            <button
              type="button"
              aria-label={`播放 ${stats.topTrack.song.name}`}
              title="立即播放"
              onClick={() => void playSong(stats.topTrack!.song, [stats.topTrack!.song])}
              className="size-8 rounded-full bg-[var(--accent)] text-[var(--accent-fg)] grid place-items-center hover:brightness-105 active:scale-95 cursor-pointer shrink-0 transition-all shadow-xs"
            >
              <Play className="size-3.5 fill-current ml-0.5" />
            </button>
          </>
        ) : (
          <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
            <Flame className="size-3.5" />
            <span>听满几首歌后展示单曲排行</span>
          </div>
        )}
      </div>
    </div>
  );
}
