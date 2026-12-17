"use client";

import { useState, useEffect, useRef } from "react";
import { MessageCircle, ThumbsUp, Send, Loader2, Trash2, ChevronDown } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { PLAYER_DIALOG_SIZE } from "./dialog-sizes";
import type { Song } from "@/lib/types";

const PAGE_SIZE = 50;

interface Comment {
  id: string;
  user: { nickname: string; avatarUrl: string };
  content: string;
  likedCount: number;
  time: number;
  isLocal?: boolean;
}

interface CommentsDialogProps {
  song: Song | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function loadLocalComments(songId: number): Comment[] {
  if (typeof window === "undefined") return [];
  try { return JSON.parse(localStorage.getItem(`fc_${songId}`) || "[]"); } catch { return []; }
}
function saveLocalComments(songId: number, c: Comment[]) { localStorage.setItem(`fc_${songId}`, JSON.stringify(c)); }
function loadLikes(): Record<string, boolean> {
  if (typeof window === "undefined") return {};
  try { return JSON.parse(localStorage.getItem("fc_likes") || "{}"); } catch { return {}; }
}
function saveLikes(l: Record<string, boolean>) { localStorage.setItem("fc_likes", JSON.stringify(l)); }
function formatTime(ts: number): string {
  if (!ts) return "";
  const d = new Date(ts);
  if (isNaN(d.getTime())) return "";
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

/**
 * 解析网易云评论内容，将 <img> 表情标签渲染为真实图片。
 * 仅允许 *.music.126.net 域名的 img 标签，其他 HTML 原样转义防 XSS。
 */
function CommentContent({ content }: { content: string }) {
  // 匹配网易云表情 img 标签：<img src="https://p?.music.126.net/..."/>
  const parts = content.split(/(<img\s+src="https:\/\/(?:[\w-]+\.)*music\.126\.net\/[^"]*"[^>]*\/?>)/g);

  return (
    <p className="text-sm mt-0.5 break-words leading-relaxed">
      {parts.map((part, i) => {
        const m = part.match(/^<img\s+src="(https:\/\/(?:[\w-]+\.)*music\.126\.net\/[^"]*)"[^>]*\/?>$/);
        if (m) {
          return (
            <img
              key={i}
              src={m[1]}
              alt="[表情]"
              className="inline-block align-text-bottom mx-0.5"
              style={{ width: 24, height: 24 }}
              loading="lazy"
              referrerPolicy="no-referrer"
            />
          );
        }
        return <span key={i}>{part}</span>;
      })}
    </p>
  );
}

export function CommentsDialog({ song, open, onOpenChange }: CommentsDialogProps) {
  const [comments, setComments] = useState<Comment[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [likedMap, setLikedMap] = useState<Record<string, boolean>>({});
  const [hasMore, setHasMore] = useState(false);
  const [total, setTotal] = useState(0);
  const offsetRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const { showToast } = useToast();

  // 加载评论
  const fetchComments = (songId: number, offset: number, append = false) => {
    if (!append) setLoading(true);
    else setLoadingMore(true);

    const signal = abortRef.current?.signal;
    fetch(`/api/music/comments?id=${songId}&limit=${PAGE_SIZE}&offset=${offset}`, {
      signal,
    })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((data) => {
        if (signal?.aborted) return;
        // 网易云响应里 hotComments（热门，固定不变）与 comments（最新，按 offset 分页）
        // 是两个列表：首页合并展示两者；"加载更多"只取 comments 继续分页 ——
        // 若仍优先取 hotComments，会把同样的热门评论再次追加，导致 React 重复 key
        const hot = Array.isArray(data.hotComments) ? data.hotComments : [];
        const latest = Array.isArray(data.comments) ? data.comments : [];
        const rawList = append ? latest : [...hot, ...latest];
        const hasMoreRemote = !!data.more;
        const totalRemote = data.total ?? 0;
        setHasMore(hasMoreRemote);
        if (totalRemote > 0) setTotal(totalRemote);

        if (!Array.isArray(rawList) || rawList.length === 0) {
          if (!append && !loadLocalComments(songId).length) setError("暂无评论，快来发表第一条吧");
          else setHasMore(false);
          return;
        }
        // 页内去重（热门与最新可能有交集）
        const seenPage = new Set<string>();
        const remote: Comment[] = [];
        for (const c of rawList as Record<string, unknown>[]) {
          const id = String(c.commentId || "");
          if (!id || seenPage.has(id)) continue;
          seenPage.add(id);
          remote.push({
            id,
            user: {
              nickname: String((c.user as Record<string, string>)?.nickname || "匿名"),
              avatarUrl: String((c.user as Record<string, string>)?.avatarUrl || ""),
            },
            content: String(c.content || ""),
            likedCount: Number(c.likedCount || 0),
            time: Number(c.time || 0),
          });
        }

        if (append) {
          // 追加时对照已有列表去重（含本地评论），成功后推进"最新评论"的分页偏移
          setComments((prev) => {
            const ids = new Set(prev.map((c) => c.id));
            const fresh = remote.filter((r) => !ids.has(r.id));
            return [...prev, ...fresh];
          });
          offsetRef.current += PAGE_SIZE;
        } else {
          const local = loadLocalComments(songId);
          const localIds = new Set(local.map((l) => l.id));
          setComments([...local, ...remote.filter((r) => !localIds.has(r.id))]);
          // 首页已消费 comments 的第 1 页（limit 条）
          offsetRef.current = PAGE_SIZE;
        }
      })
      .catch((err) => {
        if (signal?.aborted || err.name === "AbortError") return;
        if (!append && !loadLocalComments(songId).length) setError("加载评论失败");
      })
      .finally(() => {
        if (signal?.aborted) return;
        setLoading(false);
        setLoadingMore(false);
      });
  };

  useEffect(() => {
    if (!song || !open) return;
    if (abortRef.current) abortRef.current.abort();

    const controller = new AbortController();
    abortRef.current = controller;

    // 状态重置与请求延后一拍，避免同步 setState 触发级联渲染告警
    const t = setTimeout(() => {
      offsetRef.current = 0;
      setError(null);
      setInput("");
      setLikedMap(loadLikes());
      setTotal(0);
      setHasMore(false);
      setLoadingMore(false);
      const local = loadLocalComments(song.id);
      setComments(local);
      // QQ、酷狗的数值 ID 是本地映射，不能拿它们去请求网易云的其他歌曲。
      if (song.platform && song.platform !== "netease") {
        setLoading(false);
        if (!local.length) setError("该平台仅显示本机评论");
      } else fetchComments(song.id, 0);
    }, 0);

    return () => { clearTimeout(t); controller.abort(); };
  }, [song, open]);

  // 加载更多：offset 指向"最新评论"分页（首页已消费第 1 页），由 fetchComments 成功后推进
  const loadMore = () => {
    if (!song) return;
    fetchComments(song.id, offsetRef.current, true);
  };

  // 点赞
  const toggleLike = (commentId: string) => {
    const likes = loadLikes();
    if (likes[commentId]) {
      delete likes[commentId];
      setComments((prev) => prev.map((c) => c.id === commentId ? { ...c, likedCount: Math.max(0, c.likedCount - 1) } : c));
    } else {
      likes[commentId] = true;
      setComments((prev) => prev.map((c) => c.id === commentId ? { ...c, likedCount: c.likedCount + 1 } : c));
    }
    try { saveLikes(likes); } catch { showToast("点赞状态仅本次有效", "warning"); }
    setLikedMap(likes);
  };

  // 发送
  const handleSend = () => {
    if (!song || !input.trim()) return;
    setSending(true);
    const c: Comment = {
      id: `local_${Date.now()}`,
      user: { nickname: "我", avatarUrl: "" },
      content: input.trim(),
      likedCount: 0, time: Date.now(), isLocal: true,
    };
    const all = loadLocalComments(song.id);
    try { saveLocalComments(song.id, [c, ...all]); }
    catch { setSending(false); showToast("无法保存本机评论", "error"); return; }
    setComments((prev) => [c, ...prev]);
    setInput(""); setError(null); setSending(false);
    showToast("评论已保存到本机");
  };

  // 删除
  const handleDelete = (commentId: string) => {
    if (!song) return;
    try { saveLocalComments(song.id, loadLocalComments(song.id).filter((c: Comment) => c.id !== commentId)); }
    catch { showToast("删除本机评论失败", "error"); return; }
    setComments((prev) => prev.filter((c) => c.id !== commentId));
    showToast("已删除");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn("bg-background border shadow-2xl flex flex-col p-0 overflow-hidden rounded-2xl", PLAYER_DIALOG_SIZE)}>
        <DialogHeader className="px-5 pt-4 pb-2 flex-shrink-0">
          <DialogTitle className="flex items-center gap-2 text-base">
            <MessageCircle className="h-5 w-5" /> 评论
            {total > 0 && <span className="text-xs font-normal text-muted-foreground">({total.toLocaleString()}条)</span>}
          </DialogTitle>
          <p className="text-xs text-muted-foreground truncate">{song?.name} - {song?.artists?.map((a: {name: string}) => a.name).join(" / ")}</p>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto px-5 min-h-0">
          {loading ? (
            <div className="space-y-4 py-2">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="flex gap-3"><Skeleton className="w-8 h-8 rounded-full bg-muted shrink-0" /><div className="flex-1 space-y-2"><Skeleton className="h-3 w-16 bg-muted" /><Skeleton className="h-4 w-full bg-muted" /></div></div>
              ))}
            </div>
          ) : error ? (
            <div className="flex items-center justify-center h-full text-muted-foreground text-sm py-12">{error}</div>
          ) : (
            <div className="space-y-3 py-2">
              {comments.map((c) => (
                <div key={c.id} className="flex gap-3 group">
                  {c.user?.avatarUrl ? (
                    <img src={c.user.avatarUrl + "?param=50y50"} alt="" loading="lazy" decoding="async" className="w-8 h-8 rounded-full object-cover shrink-0" />
                  ) : (
                    <div className="w-8 h-8 rounded-full bg-primary/15 flex items-center justify-center shrink-0"><span className="text-xs font-bold text-primary">{(c.user?.nickname || "?")[0]}</span></div>
                  )}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-medium">{c.user?.nickname || "匿名"}</span>
                      {c.isLocal && <span className="text-[10px] text-primary/60 bg-primary/10 px-1 rounded">我</span>}
                    </div>
                    <CommentContent content={c.content} />
                    <div className="flex items-center gap-3 mt-1">
                      <span className="text-[10px] text-muted-foreground/60">{formatTime(c.time)}</span>
                      <button onClick={() => toggleLike(c.id)} className={`flex items-center gap-0.5 text-[11px] transition-colors cursor-pointer ${likedMap[c.id] ? "text-red-400" : "text-muted-foreground/50 hover:text-muted-foreground"}`}>
                        <ThumbsUp className="h-3 w-3" fill={likedMap[c.id] ? "currentColor" : "none"} />{c.likedCount > 0 && <span>{c.likedCount}</span>}
                      </button>
                      {c.isLocal && (
                        <button onClick={() => handleDelete(c.id)} className="text-[10px] text-muted-foreground/40 hover:text-red-400 opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer flex items-center gap-0.5"><Trash2 className="h-3 w-3" />删除</button>
                      )}
                    </div>
                  </div>
                </div>
              ))}

              {/* 加载更多 */}
              {hasMore && (
                <button onClick={loadMore} disabled={loadingMore} className="w-full py-3 text-xs text-muted-foreground hover:text-foreground transition-colors cursor-pointer flex items-center justify-center gap-1">
                  {loadingMore ? <Loader2 className="h-3 w-3 animate-spin" /> : <ChevronDown className="h-3 w-3" />}
                  {loadingMore ? "加载中..." : "加载更多评论"}
                </button>
              )}
            </div>
          )}
        </div>

        <div className="flex-shrink-0 px-4 py-3 border-t border-border flex items-center gap-2">
          <input value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => { if (!e.nativeEvent.isComposing && e.key === "Enter") { e.preventDefault(); handleSend(); } }} placeholder="写下评论，仅本机可见" maxLength={500} className="flex-1 bg-muted/60 rounded-full px-4 py-2 text-sm outline-none border border-border focus:border-ring transition-colors placeholder:text-muted-foreground/70" />
          <button aria-label="保存本机评论" onClick={handleSend} disabled={!input.trim() || sending} className="p-2 rounded-full bg-primary/80 hover:bg-primary text-white transition-all cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed flex items-center shrink-0">
            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
