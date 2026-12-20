import { useEffect, useState } from "react";
import { X, ThumbsUp, Loader2 } from "lucide-react";
import { fetchSongComments } from "@/lib/backend";
import type { Song } from "@/lib/types";

interface CommentRow {
  commentId: number;
  content: string;
  likedCount?: number;
  timeStr?: string;
  user?: { nickname?: string; avatarUrl?: string };
}

export function CommentsModal({ song, onClose }: { song: Song; onClose: () => void }) {
  const unsupported = !!song.platform && song.platform !== "netease";
  const [loading, setLoading] = useState(!unsupported);
  const [items, setItems] = useState<CommentRow[]>([]);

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
        const list = [...(res.hotComments as CommentRow[]), ...(res.comments as CommentRow[])];
        const seen = new Set<number>();
        setItems(list.filter((c) => c?.commentId && !seen.has(c.commentId) && (seen.add(c.commentId), true)));
        setLoading(false);
      })
      .catch(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [song, unsupported]);

  return (
    <div
      className="fixed inset-0 z-[130] bg-black/60 backdrop-blur-sm grid place-items-center p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="歌曲评论"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg max-h-[75vh] rounded-2xl border border-white/15 bg-[#16161d]/95 text-white backdrop-blur-2xl shadow-2xl flex flex-col overflow-hidden"
      >
        <div className="px-5 py-3.5 border-b border-white/10 flex items-center justify-between">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold truncate">评论 · {song.name}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="size-7 rounded-md grid place-items-center text-white/60 hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {loading ? (
            <div className="py-12 grid place-items-center text-white/50">
              <Loader2 className="size-5 animate-spin" />
            </div>
          ) : items.length === 0 ? (
            <p className="text-center text-xs text-white/50 py-12">
              {unsupported ? "当前仅支持查看网易云来源歌曲的精彩乐评" : "暂无评论"}
            </p>
          ) : (
            items.map((c) => (
              <div key={c.commentId} className="p-3 rounded-xl bg-white/[0.04] border border-white/[0.06] space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-white/55">
                  <span className="font-medium text-white/80">{c.user?.nickname || "听友"}</span>
                  <span className="flex items-center gap-1 tabular-nums">
                    <ThumbsUp className="size-3" />{c.likedCount ?? 0}
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-white/85 whitespace-pre-wrap">{c.content}</p>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
