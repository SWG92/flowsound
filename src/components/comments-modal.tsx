import { useEffect, useState } from "react";
import { X, ThumbsUp, Loader2, Flame, Clock, MessageCircle, Music2 } from "lucide-react";
import { fetchSongComments } from "@/lib/backend";
import { coverImage, fallbackCover } from "@/lib/utils";
import type { Song } from "@/lib/types";

interface CommentRow {
  commentId: number;
  content: string;
  likedCount?: number;
  timeStr?: string;
  user?: { nickname?: string; avatarUrl?: string };
}

function fmtCount(n?: number): string {
  if (!n || n <= 0) return "0";
  if (n >= 10000) return `${(n / 10000).toFixed(1)}w`;
  return String(n);
}

/**
 * 磨砂玻璃侧滑乐评抽屉：顶部带专辑模糊氛围光晕、真实用户头像、精彩热评/最新评论分栏，
 * 深浅双主题自适应，告别单调纯黑弹窗。
 */
export function CommentsModal({ song, onClose }: { song: Song; onClose: () => void }) {
  const unsupported = !!song.platform && song.platform !== "netease";
  const [loading, setLoading] = useState(!unsupported);
  const [hot, setHot] = useState<CommentRow[]>([]);
  const [latest, setLatest] = useState<CommentRow[]>([]);
  const [tab, setTab] = useState<"hot" | "latest">("hot");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  useEffect(() => {
    if (unsupported) return;
    let active = true;
    void fetchSongComments(song)
      .then((res) => {
        if (!active) return;
        const h = (res.hotComments as CommentRow[]).filter((c) => c?.commentId);
        const l = (res.comments as CommentRow[]).filter((c) => c?.commentId);
        setHot(h);
        setLatest(l);
        if (h.length === 0 && l.length > 0) setTab("latest");
        setLoading(false);
      })
      .catch(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [song, unsupported]);

  const items = tab === "hot" ? hot : latest;
  const cover = song.platform === "local" ? song.album?.picUrl : coverImage(song, 160);

  return (
    <div
      className="fixed inset-0 z-[130] bg-black/45 backdrop-blur-sm flex justify-end p-3"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="歌曲评论"
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-[440px] h-full rounded-2xl border border-[var(--border-strong)] bg-[var(--modal-bg)] text-[var(--text-primary)] backdrop-blur-3xl shadow-[0_24px_80px_rgba(0,0,0,0.55)] flex flex-col overflow-hidden"
      >
        {/* 顶部专辑光晕氛围头 */}
        <div className="relative shrink-0 px-5 pt-4 pb-3.5 border-b border-[var(--border-subtle)] overflow-hidden">
          {cover && (
            <>
              <img
                src={cover}
                onError={fallbackCover}
                alt=""
                aria-hidden="true"
                decoding="async"
                referrerPolicy="no-referrer"
                className="pointer-events-none absolute -inset-6 w-[calc(100%+48px)] h-[calc(100%+48px)] object-cover blur-3xl saturate-150 opacity-30"
              />
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-transparent to-[var(--modal-bg)]/85" />
            </>
          )}

          <div className="relative z-10 flex items-center gap-3">
            <div className="size-11 rounded-xl overflow-hidden bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shrink-0 shadow-md">
              {cover ? (
                <img src={cover} onError={fallbackCover} alt="" decoding="async" referrerPolicy="no-referrer" className="w-full h-full object-cover" />
              ) : (
                <div className="w-full h-full grid place-items-center text-[var(--text-muted)]">
                  <Music2 className="size-4 opacity-50" />
                </div>
              )}
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-bold tracking-tight truncate">{song.name}</h2>
              <p className="text-xs text-[var(--text-secondary)] truncate mt-0.5">
                {song.artists?.map((a) => a.name).join(" / ")} · 听友乐评
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭评论"
              className="size-8 rounded-full grid place-items-center bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
            >
              <X className="size-4" />
            </button>
          </div>

          {!unsupported && (
            <div className="relative z-10 mt-3.5 inline-flex items-center p-0.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
              <button
                type="button"
                onClick={() => setTab("hot")}
                className={`inline-flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  tab === "hot"
                    ? "bg-[var(--accent)] text-white shadow-sm"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Flame className="size-3" />精彩热评
                {hot.length > 0 && <span className="opacity-75 tabular-nums">{hot.length}</span>}
              </button>
              <button
                type="button"
                onClick={() => setTab("latest")}
                className={`inline-flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  tab === "latest"
                    ? "bg-[var(--accent)] text-white shadow-sm"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Clock className="size-3" />最新评论
                {latest.length > 0 && <span className="opacity-75 tabular-nums">{latest.length}</span>}
              </button>
            </div>
          )}
        </div>

        {/* 评论流 */}
        <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
          {loading ? (
            <div className="py-16 flex flex-col items-center gap-2 text-[var(--text-muted)]">
              <Loader2 className="size-5 animate-spin text-[var(--accent)]" />
              <span className="text-xs">正在加载乐评…</span>
            </div>
          ) : items.length === 0 ? (
            <div className="py-16 flex flex-col items-center gap-2 text-[var(--text-muted)]">
              <MessageCircle className="size-8 opacity-30" />
              <p className="text-xs text-center max-w-[240px]">
                {unsupported ? "当前仅支持查看网易云来源歌曲的精彩乐评" : "暂无评论"}
              </p>
            </div>
          ) : (
            items.map((c, idx) => {
              const nick = c.user?.nickname || "听友";
              const avatar = c.user?.avatarUrl
                ? `${c.user.avatarUrl.replace(/^http:\/\//, "https://")}?param=64y64`
                : "";
              const isTop = tab === "hot" && idx < 3;
              return (
                <article
                  key={c.commentId}
                  className="p-3.5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] transition-colors space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="size-7 rounded-full overflow-hidden bg-[var(--accent-soft)] text-[var(--accent)] grid place-items-center text-[11px] font-bold shrink-0 ring-1 ring-[var(--border-subtle)]">
                        {avatar ? (
                          <img src={avatar} alt="" loading="lazy" className="w-full h-full object-cover" />
                        ) : (
                          nick.slice(0, 1)
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[var(--text-primary)] truncate">{nick}</p>
                        {c.timeStr && (
                          <p className="text-[10px] text-[var(--text-muted)]">{c.timeStr}</p>
                        )}
                      </div>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] tabular-nums shrink-0 ${
                        isTop
                          ? "bg-[var(--accent-soft)] text-[var(--accent)] font-medium"
                          : "bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
                      }`}
                    >
                      <ThumbsUp className="size-2.5" />
                      {fmtCount(c.likedCount)}
                    </span>
                  </div>
                  <p className="text-[13px] leading-[1.65] text-[var(--text-primary)]/90 whitespace-pre-wrap pl-9.5">
                    {c.content}
                  </p>
                </article>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
