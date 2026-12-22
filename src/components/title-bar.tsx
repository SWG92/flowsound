import { useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Search,
  X,
  PictureInPicture2,
  Minus,
  Square,
  Copy,
  Disc3,
  UserRound,
  Clock,
  Flame,
  Trash2,
  Sparkles,
} from "lucide-react";
import { usePlayerStore } from "@/lib/store";
import { MAX_SEARCH_HISTORY, STORAGE_KEYS } from "@/lib/constants";
import {
  isTauri,
  setMiniMode,
  suggestMusic,
  windowClose,
  windowIsMaximized,
  windowMinimize,
  windowStartDragging,
  windowToggleMax,
} from "@/lib/backend";
import type { SuggestResult } from "@/lib/types";

const HOT_CHIPS = ["周杰伦", "孙燕姿", "林俊杰", "邓紫棋", "陈奕迅", "告五人", "轻音乐"];

function loadSearchHistory(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.searchHistory);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.filter((s): s is string => typeof s === "string").slice(0, 10) : [];
  } catch {
    return [];
  }
}

function saveSearchHistory(list: string[]) {
  try {
    localStorage.setItem(STORAGE_KEYS.searchHistory, JSON.stringify(list.slice(0, MAX_SEARCH_HISTORY)));
  } catch { /* ignore */ }
}

interface TitleBarProps {
  searchInputRef: React.RefObject<HTMLInputElement | null>;
}

export function TitleBar({ searchInputRef }: TitleBarProps) {
  const navPos = usePlayerStore((s) => s.navPos);
  const navLen = usePlayerStore((s) => s.navStack.length);
  const goBack = usePlayerStore((s) => s.goBack);
  const goForward = usePlayerStore((s) => s.goForward);
  const navigate = usePlayerStore((s) => s.navigate);
  const searchQuery = usePlayerStore((s) => s.searchQuery);
  const currentSong = usePlayerStore((s) => s.currentSong);
  const setShowFullPlayer = usePlayerStore((s) => s.setShowFullPlayer);
  const setMiniStore = usePlayerStore((s) => s.setMiniMode);

  const [input, setInput] = useState(searchQuery);
  const [focused, setFocused] = useState(false);
  const [history, setHistory] = useState<string[]>(() => loadSearchHistory());
  const [suggest, setSuggest] = useState<SuggestResult>({ artists: [], songs: [] });
  const [activeIdx, setActiveIdx] = useState(-1);
  const [maximized, setMaximized] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const desktop = isTauri();

  useEffect(() => {
    setInput(searchQuery);
  }, [searchQuery]);

  useEffect(() => {
    if (!desktop) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const sync = () => {
      void windowIsMaximized().then(setMaximized).catch(() => {});
    };
    sync();
    const onResize = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(sync, 120);
    };
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      if (timer) clearTimeout(timer);
    };
  }, [desktop]);

  useEffect(() => {
    const q = input.trim();
    if (!q || !focused) {
      setSuggest({ artists: [], songs: [] });
      setActiveIdx(-1);
      return;
    }
    let cancelled = false;
    const t = setTimeout(() => {
      void suggestMusic(q)
        .then((res) => {
          if (!cancelled) {
            setSuggest(res);
            setActiveIdx(-1);
          }
        })
        .catch(() => {});
    }, 220);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [input, focused]);

  useEffect(() => {
    setActiveIdx(-1);
  }, [input, focused]);

  useEffect(() => {
    if (!focused) return;
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setFocused(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [focused]);

  const submit = (kw?: string) => {
    const q = (kw ?? input).trim();
    if (!q) return;
    setInput(q);
    setFocused(false);
    searchInputRef.current?.blur();
    const nextHist = [q, ...history.filter((h) => h !== q)].slice(0, 10);
    setHistory(nextHist);
    saveSearchHistory(nextHist);
    navigate("search", { query: q });
  };

  const clearHistory = () => {
    setHistory([]);
    saveSearchHistory([]);
  };

  const removeHistory = (item: string) => {
    const next = history.filter((h) => h !== item);
    setHistory(next);
    saveSearchHistory(next);
  };

  const handleToggleMax = async () => {
    const m = await windowToggleMax();
    setMaximized(m);
  };

  const handleMini = async () => {
    const enabled = await setMiniMode(true);
    setMiniStore(enabled);
  };

  const suggestItems = [
    ...suggest.artists.map((a) => ({ kind: "artist" as const, query: a.name })),
    ...suggest.songs.map((s) => ({ kind: "song" as const, query: `${s.name} ${s.artist}`.trim() })),
  ];
  const hasSuggest = focused && suggestItems.length > 0;
  const showQuickDrop = focused && !input.trim();

  return (
    <header
      className="h-[54px] shrink-0 flex items-center gap-3 px-4 border-b border-[var(--border-subtle)]/70 bg-transparent select-none relative z-30"
      onMouseDown={(e) => {
        if (!desktop) return;
        const target = e.target as HTMLElement;
        if (target.closest("button, input, a, [data-no-drag]")) return;
        if (e.buttons === 1) {
          if (e.detail === 2) void handleToggleMax();
          else void windowStartDragging();
        }
      }}
    >
      {/* 前进 / 后退 */}
      <div className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          disabled={navPos <= 0}
          onClick={goBack}
          title="后退"
          className="size-8 rounded-lg grid place-items-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-25 disabled:pointer-events-none transition-colors cursor-pointer"
        >
          <ChevronLeft className="size-4" />
        </button>
        <button
          type="button"
          disabled={navPos >= navLen - 1}
          onClick={goForward}
          title="前进"
          className="size-8 rounded-lg grid place-items-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-25 disabled:pointer-events-none transition-colors cursor-pointer"
        >
          <ChevronRight className="size-4" />
        </button>
      </div>

      {/* 居中极简搜索框 */}
      <div ref={wrapRef} data-no-drag className="relative flex-1 max-w-md mx-auto">
        <div
          className={`flex items-center gap-2.5 h-9 px-3.5 rounded-xl border transition-all duration-150 ${
            focused
              ? "bg-[var(--bg-elevated)] border-[var(--accent)]/60 ring-2 ring-[var(--accent)]/20 shadow-xs"
              : "bg-[var(--bg-surface)] border-[var(--border-subtle)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]/60"
          }`}
        >
          <Search
            className={`size-4 shrink-0 transition-colors ${
              focused ? "text-[var(--accent)]" : "text-[var(--text-muted)]"
            }`}
          />
          <input
            ref={searchInputRef}
            type="text"
            value={input}
            placeholder="搜索歌曲、歌手、专辑…"
            onFocus={() => setFocused(true)}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (hasSuggest && e.key === "ArrowDown") {
                e.preventDefault();
                setActiveIdx((prev) => (prev + 1) % suggestItems.length);
                return;
              }
              if (hasSuggest && e.key === "ArrowUp") {
                e.preventDefault();
                setActiveIdx((prev) => (prev <= 0 ? suggestItems.length - 1 : prev - 1));
                return;
              }
              if (e.key === "Enter") {
                if (activeIdx >= 0 && suggestItems[activeIdx]) {
                  submit(suggestItems[activeIdx].query);
                } else {
                  submit();
                }
              }
              if (e.key === "Escape") {
                setFocused(false);
                setActiveIdx(-1);
                searchInputRef.current?.blur();
              }
            }}
            className="flex-1 min-w-0 bg-transparent border-0 outline-none text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
          />
          {input ? (
            <button
              type="button"
              onClick={() => { setInput(""); searchInputRef.current?.focus(); }}
              className="size-6 rounded-md grid place-items-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
              aria-label="清空搜索"
            >
              <X className="size-3.5" />
            </button>
          ) : (
            <kbd className="hidden sm:inline-block text-[10px] font-medium text-[var(--text-muted)] px-1.5 py-0.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-hover)] font-sans">
              Ctrl K
            </kbd>
          )}
        </div>

        {showQuickDrop && (
          <div className="absolute left-0 right-0 top-full mt-2 rounded-2xl border border-[var(--border-strong)] bg-[var(--modal-bg)] backdrop-blur-xl shadow-[var(--shadow-elevated)] p-3.5 space-y-3 z-50">
            {history.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                  <span className="inline-flex items-center gap-1"><Clock className="size-3" />最近搜索</span>
                  <button
                    type="button"
                    onClick={clearHistory}
                    className="inline-flex items-center gap-0.5 hover:text-rose-400 transition-colors cursor-pointer"
                  >
                    <Trash2 className="size-3" />清空
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {history.map((h) => (
                    <span
                      key={h}
                      className="inline-flex items-center rounded-full bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors pl-2.5 pr-1 py-0.5 gap-1"
                    >
                      <button
                        type="button"
                        onClick={() => submit(h)}
                        className="cursor-pointer py-0.5"
                      >
                        {h}
                      </button>
                      <button
                        type="button"
                        aria-label={`删除搜索记录 ${h}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          removeHistory(h);
                        }}
                        className="size-4 rounded-full grid place-items-center text-[var(--text-muted)] hover:text-rose-400 hover:bg-[var(--bg-active)] cursor-pointer"
                      >
                        <X className="size-2.5" />
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            )}
            <div className="space-y-2">
              <p className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
                <Flame className="size-3 text-[var(--accent)]" />热门探索
              </p>
              <div className="flex flex-wrap gap-1.5">
                {HOT_CHIPS.map((kw) => (
                  <button
                    key={kw}
                    type="button"
                    onClick={() => submit(kw)}
                    className="px-2.5 py-1 rounded-full bg-[var(--bg-surface)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)] border border-[var(--border-subtle)] hover:border-[var(--accent)]/30 text-xs text-[var(--text-secondary)] cursor-pointer transition-colors"
                  >
                    {kw}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {hasSuggest && (
          <div
            role="listbox"
            aria-label="搜索建议"
            className="absolute left-0 right-0 top-full mt-2 rounded-2xl border border-[var(--border-strong)] bg-[var(--modal-bg)] backdrop-blur-xl shadow-[var(--shadow-elevated)] p-1.5 z-50"
          >
            {suggest.artists.length > 0 && (
              <div className="mb-1">
                <p className="px-2.5 py-1 text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]">歌手</p>
                {suggest.artists.map((a, idx) => {
                  const selected = activeIdx === idx;
                  return (
                    <button
                      key={a.id}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onMouseEnter={() => setActiveIdx(idx)}
                      onClick={() => submit(a.name)}
                      className={`w-full flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs text-left cursor-pointer transition-colors ${
                        selected ? "bg-[var(--bg-hover)] text-[var(--accent)] font-medium" : "hover:bg-[var(--bg-hover)]"
                      }`}
                    >
                      <UserRound className={`size-3.5 ${selected ? "text-[var(--accent)]" : "text-[var(--text-muted)]"}`} />
                      <span className="truncate">{a.name}</span>
                    </button>
                  );
                })}
              </div>
            )}
            {suggest.songs.length > 0 && (
              <div>
                <p className="px-2.5 py-1 text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]">单曲</p>
                {suggest.songs.map((s, idx) => {
                  const flatIdx = suggest.artists.length + idx;
                  const selected = activeIdx === flatIdx;
                  return (
                    <button
                      key={`${s.name}-${idx}`}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onMouseEnter={() => setActiveIdx(flatIdx)}
                      onClick={() => submit(`${s.name} ${s.artist}`.trim())}
                      className={`w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-xl text-xs text-left cursor-pointer transition-colors ${
                        selected ? "bg-[var(--bg-hover)] text-[var(--accent)] font-medium" : "hover:bg-[var(--bg-hover)]"
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <Disc3 className={`size-3.5 shrink-0 ${selected ? "text-[var(--accent)]" : "text-[var(--text-muted)]"}`} />
                        <span className={`truncate ${selected ? "text-[var(--accent)]" : "text-[var(--text-primary)]"}`}>{s.name}</span>
                      </span>
                      <span className="truncate text-[var(--text-secondary)] max-w-[40%] shrink-0">{s.artist}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 右侧快捷沉浸入口 + 原生风格窗口控制区 */}
      <div className="flex items-center justify-end gap-1 shrink-0 min-w-[68px]">
        {currentSong && (
          <button
            type="button"
            title="打开沉浸歌词舞台 (L)"
            onClick={() => setShowFullPlayer(true)}
            className="hidden sm:inline-flex items-center gap-1.5 h-8 px-2.5 rounded-xl bg-[var(--bg-surface)] hover:bg-[var(--accent-soft)] border border-[var(--border-subtle)] hover:border-[var(--accent)]/35 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--accent)] transition-all cursor-pointer"
          >
            <Sparkles className="size-3.5" />
            <span className="hidden xl:inline">沉浸歌词</span>
          </button>
        )}
        {desktop && (
          <>
            <button
              type="button"
              title="迷你播放器"
              onClick={() => void handleMini()}
              className="size-8 rounded-lg grid place-items-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
            >
              <PictureInPicture2 className="size-3.5" />
            </button>
            <button
              type="button"
              title="最小化"
              onClick={() => void windowMinimize()}
              className="size-8 rounded-lg grid place-items-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
            >
              <Minus className="size-3.5" />
            </button>
            <button
              type="button"
              title={maximized ? "还原" : "最大化"}
              onClick={() => void handleToggleMax()}
              className="size-8 rounded-lg grid place-items-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
            >
              {maximized ? <Copy className="size-3" /> : <Square className="size-3" />}
            </button>
            <button
              type="button"
              title="关闭"
              onClick={() => void windowClose()}
              className="size-8 rounded-lg grid place-items-center text-[var(--text-secondary)] hover:text-white hover:bg-rose-600 transition-colors cursor-pointer"
            >
              <X className="size-4" />
            </button>
          </>
        )}
      </div>
    </header>
  );
}
