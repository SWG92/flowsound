"use client";

import { useState, useRef, useEffect, useId } from "react";
import { useRouter } from "next/navigation";
import { Search, X, Clock, UserRound, Music2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useSearchStore } from "@/lib/search-store";
import { searchSuggest, type SearchSuggest } from "@/lib/api";
import { cn } from "@/lib/utils";

interface SearchBarProps {
  defaultValue?: string;
  onSearch?: (query: string) => void;
  autoFocus?: boolean;
}

export function SearchBar({ defaultValue = "", onSearch, autoFocus }: SearchBarProps) {
  const [query, setQuery] = useState(defaultValue);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [suggest, setSuggest] = useState<SearchSuggest | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const router = useRouter();
  const history = useSearchStore((s) => s.history);
  const { addToHistory, clearHistory, removeFromHistory } = useSearchStore.getState();

  const keyword = query.trim();
  const options = !keyword
    ? history.map((value) => ({ value, icon: Clock, type: "历史" }))
    : [
      ...(suggest?.artists || []).map((a) => ({ value: a.name, icon: UserRound, type: "歌手" })),
      ...(suggest?.songs || []).map((s) => ({ value: [s.name, s.artist].filter(Boolean).join(" "), icon: Music2, type: "歌曲" })),
    ];
  const visible = open && options.length > 0;
  const selected = visible ? options[active] : undefined;

  const search = (value: string) => {
    const q = value.trim().slice(0, 100);
    if (!q) return;
    addToHistory(q);
    setQuery(q);
    setOpen(false);
    setActive(-1);
    if (onSearch) onSearch(q);
    else router.push(`/search?q=${encodeURIComponent(q)}`);
  };

  useEffect(() => {
    if (!open || !keyword) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const result = await searchSuggest(keyword, controller.signal);
      if (!controller.signal.aborted) setSuggest(result);
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, keyword]);

  useEffect(() => {
    if (active >= 0) document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [active, listId]);

  function change(value: string) {
    setQuery(value);
    setOpen(true);
    setSuggest(null);
    setActive(-1);
  }

  return (
    <div className="relative z-20" role="search" onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) {
        setOpen(false);
        setActive(-1);
      }
    }}>
      <div className="flex items-center gap-2">
        <div className="relative flex-1 min-w-0">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground pointer-events-none z-10" />
          <Input
            ref={input}
            role="combobox"
            aria-label="搜索歌曲、歌手、专辑"
            aria-expanded={visible}
            aria-autocomplete="list"
            aria-controls={visible ? listId : undefined}
            aria-activedescendant={selected ? `${listId}-${active}` : undefined}
            autoComplete="off"
            enterKeyHint="search"
            maxLength={100}
            value={query}
            onChange={(e) => change(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === "Enter") {
                e.preventDefault();
                search(selected?.value || keyword);
              } else if (e.key === "Escape") {
                setOpen(false);
                setActive(-1);
              } else if (options.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
                e.preventDefault();
                setOpen(true);
                setActive(e.key === "ArrowDown" ? (active + 1) % options.length : (active <= 0 ? options.length : active) - 1);
              }
            }}
            onFocus={() => setOpen(true)}
            onClick={() => setOpen(true)}
            placeholder="搜索歌曲、歌手、专辑"
            className="h-10 rounded-full pl-10 pr-9 bg-white/50 border-black/5 dark:bg-white/8"
            autoFocus={autoFocus}
          />
          {query && <Button variant="ghost" size="icon" aria-label="清空搜索框"
            className="absolute right-1 top-1/2 -translate-y-1/2 rounded-full cursor-pointer"
            onClick={() => { change(""); input.current?.focus(); }}><X /></Button>}
        </div>
        <Button onClick={() => search(keyword)} className="cursor-pointer rounded-full h-10 px-5" disabled={!keyword}>搜索</Button>
      </div>
      {visible && (
        <div className="absolute top-full mt-2 left-0 right-0 bg-background border rounded-2xl shadow-xl overflow-hidden"
          onMouseDown={(e) => e.preventDefault()}>
          {!keyword && (
            <div className="flex items-center justify-between px-4 py-2 border-b text-xs text-muted-foreground">
              搜索历史<button onClick={clearHistory} className="hover:text-foreground cursor-pointer">清除全部</button>
            </div>
          )}
          <div role="listbox" aria-label={keyword ? "搜索建议" : "搜索历史"} id={listId} className="py-1 max-h-[min(18rem,42dvh)] overflow-y-auto">
            {options.map(({ value, icon: Icon, type }, i) => (
              <div key={i} className={cn("flex items-center px-3 gap-2 hover:bg-primary/10", active === i && "bg-primary/10")}>
                <button role="option" id={`${listId}-${i}`} aria-selected={active === i} onClick={() => search(value)}
                  className="flex flex-1 min-w-0 items-center gap-3 py-2.5 text-left text-sm cursor-pointer">
                  <Icon className="size-4 text-muted-foreground shrink-0" />
                  <span className="flex-1 truncate">{value}</span>
                  {keyword && <span className="text-xs text-muted-foreground">{type}</span>}
                </button>
                {!keyword && <button aria-label={`删除搜索记录 ${value}`} onClick={() => { removeFromHistory(value); setActive(-1); }}
                  className="p-2 text-muted-foreground hover:text-foreground cursor-pointer"><X className="size-4" /></button>}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
