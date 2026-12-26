import { useCallback, useEffect, useState } from "react";
import { Loader2, Search, Sparkles, X } from "lucide-react";
import { usePlayerStore } from "@/lib/store";
import { useToastStore } from "@/lib/toast-store";
import {
  fetchLyricByCandidate,
  searchLyricCandidates,
  type LyricCandidate,
} from "@/lib/backend";
import type { Song } from "@/lib/types";

function fmtDur(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "--:--";
  const sec = Math.round(ms / 1000);
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
}

interface LyricPickerModalProps {
  open: boolean;
  song: Song;
  actualDurationSec: number;
  onClose: () => void;
}

export function LyricPickerModal({
  open,
  song,
  actualDurationSec,
  onClose,
}: LyricPickerModalProps) {
  const setLyrics = usePlayerStore((s) => s.setLyrics);
  const resetLyricOffset = usePlayerStore((s) => s.resetLyricOffset);
  const showToast = useToastStore((s) => s.showToast);

  const artistStr = song.artists?.map((a) => a.name).filter(Boolean).join(" / ") || "";
  const defaultKw = artistStr ? `${artistStr} - ${song.name}` : song.name;
  const targetDurMs = actualDurationSec > 0 ? Math.round(actualDurationSec * 1000) : song.duration || 0;

  const [keyword, setKeyword] = useState(defaultKw);
  const [candidates, setCandidates] = useState<LyricCandidate[]>([]);
  const [loading, setLoading] = useState(false);
  const [applyingId, setApplyingId] = useState<string | null>(null);
  const [searched, setSearched] = useState(false);

  const runSearch = useCallback(
    async (kw: string) => {
      const clean = kw.trim();
      if (!clean) return;
      setLoading(true);
      setSearched(true);
      const list = await searchLyricCandidates(clean, targetDurMs);
      setCandidates(list);
      setLoading(false);
    },
    [targetDurMs]
  );

  useEffect(() => {
    if (!open) return;
    setKeyword(defaultKw);
    setCandidates([]);
    setApplyingId(null);
    void runSearch(defaultKw);
  }, [open, defaultKw, runSearch]);

  if (!open) return null;

  const handleApply = async (cand: LyricCandidate) => {
    setApplyingId(cand.id);
    const lines = await fetchLyricByCandidate(cand);
    setApplyingId(null);
    if (!lines.length) {
      showToast("该版本歌词拉取失败，请尝试其他候选", "warning");
      return;
    }
    if (usePlayerStore.getState().currentSong?.id === song.id) {
      setLyrics(lines);
      resetLyricOffset();
      showToast(`已切换歌词版本：${cand.song || song.name}`, "success");
    }
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm grid place-items-center p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="更换歌词版本"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl border border-white/14 bg-[#11131d]/96 backdrop-blur-2xl shadow-[0_32px_80px_rgba(0,0,0,0.78)] p-4 text-white flex flex-col max-h-[78vh] gap-3"
      >
        <div className="flex items-center justify-between gap-2 shrink-0">
          <div>
            <h2 className="text-sm font-semibold">更换歌词版本</h2>
            <p className="text-[11px] text-white/48 mt-0.5 truncate max-w-[300px]">
              当前曲目：{song.name}
              {targetDurMs > 0 ? ` · ${fmtDur(targetDurMs)}` : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭歌词版本选择"
            className="size-7.5 rounded-full grid place-items-center text-white/50 hover:text-white hover:bg-white/10 cursor-pointer transition-colors"
          >
            <X className="size-4" />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runSearch(keyword);
          }}
          className="flex items-center gap-2 shrink-0"
        >
          <div className="flex-1 flex items-center gap-2 h-9 px-3 rounded-xl bg-white/[0.06] border border-white/12 focus-within:border-white/30 transition-colors">
            <Search className="size-3.5 text-white/45 shrink-0" />
            <input
              type="text"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="输入歌手 - 歌名搜索候选歌词…"
              className="flex-1 min-w-0 bg-transparent text-xs text-white outline-none placeholder:text-white/38"
            />
          </div>
          <button
            type="submit"
            disabled={loading || !keyword.trim()}
            className="h-9 px-3.5 rounded-xl bg-white/16 hover:bg-white/24 text-xs font-medium disabled:opacity-40 cursor-pointer transition-colors shrink-0"
          >
            搜索
          </button>
        </form>

        <div className="flex-1 min-h-0 overflow-y-auto space-y-1.5 pr-0.5">
          {loading ? (
            <div className="py-10 flex flex-col items-center justify-center gap-2 text-xs text-white/50">
              <Loader2 className="size-5 animate-spin" />
              <span>正在检索候选歌词…</span>
            </div>
          ) : candidates.length === 0 ? (
            <div className="py-10 text-center text-xs text-white/45">
              {searched ? "未找到匹配的歌词版本，试试简化关键词" : "输入关键词检索歌词"}
            </div>
          ) : (
            candidates.map((cand) => {
              const diffSec =
                targetDurMs > 0 && cand.duration > 0
                  ? Math.round(Math.abs(cand.duration - targetDurMs) / 1000)
                  : null;
              const isBusy = applyingId === cand.id;
              return (
                <button
                  key={`${cand.id}-${cand.accesskey}`}
                  type="button"
                  disabled={applyingId !== null}
                  onClick={() => void handleApply(cand)}
                  className="w-full text-left px-3 py-2.5 rounded-xl bg-white/[0.04] hover:bg-white/10 border border-white/8 hover:border-white/16 disabled:opacity-55 transition-colors cursor-pointer flex items-center justify-between gap-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-xs font-semibold truncate text-white/94">
                        {cand.song || "未知标题"}
                      </span>
                      {cand.krctype === 2 && (
                        <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-400/15 border border-emerald-300/25 text-emerald-200 shrink-0">
                          <Sparkles className="size-2.5" />
                          逐字 KRC
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-white/52 truncate mt-0.5">
                      {cand.singer || "未知歌手"}
                    </p>
                  </div>
                  <div className="flex flex-col items-end shrink-0 tabular-nums">
                    {isBusy ? (
                      <Loader2 className="size-4 animate-spin text-white/80" />
                    ) : (
                      <>
                        <span className="text-[11px] text-white/75">{fmtDur(cand.duration)}</span>
                        {diffSec !== null && (
                          <span
                            className={`text-[10px] ${
                              diffSec <= 2 ? "text-emerald-300/90" : diffSec <= 5 ? "text-amber-300/80" : "text-white/38"
                            }`}
                          >
                            {diffSec === 0 ? "时长吻合" : `相差 ${diffSec}s`}
                          </span>
                        )}
                      </>
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
