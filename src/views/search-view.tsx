import { useEffect, useMemo, useState } from "react";
import { Loader2, Search } from "lucide-react";
import { usePlayerStore } from "@/lib/store";
import { searchPlatform } from "@/lib/backend";
import { mergeSongs } from "@/lib/song-list";
import { TrackTable } from "@/components/track-table";
import type { MusicPlatform, Song } from "@/lib/types";

type Tab = "all" | "netease" | "qq" | "kugou" | "bilibili" | "local";
const ONLINE: MusicPlatform[] = ["netease", "qq", "kugou", "bilibili"];

export function SearchView() {
  const query = usePlayerStore((s) => s.searchQuery);
  const localSongs = usePlayerStore((s) => s.localSongs);

  const [tab, setTab] = useState<Tab>("all");
  const [byPlatform, setByPlatform] = useState<Record<string, Song[]>>({});
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState<MusicPlatform[]>([]);

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setByPlatform({});
      setFailed([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setByPlatform({});
    setFailed([]);

    let remaining = ONLINE.length;
    for (const p of ONLINE) {
      void searchPlatform(p, q, 1, 25)
        .then((res) => {
          if (cancelled) return;
          setByPlatform((prev) => ({ ...prev, [p]: res.songs || [] }));
        })
        .catch(() => {
          if (cancelled) return;
          setFailed((prev) => [...prev, p]);
        })
        .finally(() => {
          if (cancelled) return;
          if (--remaining <= 0) setLoading(false);
        });
    }
    return () => { cancelled = true; };
  }, [query]);

  const localHits = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return localSongs.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.artists.some((a) => a.name.toLowerCase().includes(q)) ||
        s.album.name.toLowerCase().includes(q)
    );
  }, [localSongs, query]);

  const allMerged = useMemo(
    () =>
      mergeSongs(
        localHits,
        byPlatform.netease ?? [],
        byPlatform.qq ?? [],
        byPlatform.kugou ?? [],
        byPlatform.bilibili ?? []
      ),
    [localHits, byPlatform]
  );

  useEffect(() => {
    if (tab === "local" && localHits.length === 0) setTab("all");
  }, [tab, localHits.length]);

  const displayed = useMemo(() => {
    if (tab === "local") return localHits;
    if (tab === "all") return allMerged;
    return byPlatform[tab] ?? [];
  }, [tab, byPlatform, localHits, allMerged]);

  const tabs: { id: Tab; label: string; count: number }[] = [
    { id: "all", label: "全部", count: allMerged.length },
    { id: "netease", label: "网易云", count: (byPlatform.netease ?? []).length },
    { id: "qq", label: "QQ音乐", count: (byPlatform.qq ?? []).length },
    { id: "kugou", label: "酷狗", count: (byPlatform.kugou ?? []).length },
    { id: "bilibili", label: "B站音频", count: (byPlatform.bilibili ?? []).length },
    ...(localHits.length > 0 ? [{ id: "local" as const, label: "本地", count: localHits.length }] : []),
  ];

  if (!query.trim()) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-[var(--text-muted)] gap-2">
        <Search className="size-10 opacity-25" />
        <p className="text-sm">在顶部搜索框输入歌名、歌手或专辑</p>
        <p className="text-xs opacity-65">按 Ctrl + K 可随时快速聚焦搜索</p>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col min-h-0 px-6 pt-5 pb-2 gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-baseline gap-2.5 min-w-0">
          <h1 className="text-xl font-bold truncate">「{query}」</h1>
          {loading && <Loader2 className="size-4 animate-spin text-[var(--accent)]" />}
          {failed.length > 0 && !loading && (
            <span className="text-xs text-[var(--text-muted)]">部分平台响应超时，已展示其余结果</span>
          )}
        </div>

        <div className="inline-flex items-center p-1 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`px-3 py-1 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                tab === t.id
                  ? "bg-[var(--accent)] text-[var(--accent-fg)] shadow-sm"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              {t.label}
              {t.count > 0 && <span className={`ml-1 tabular-nums ${tab === t.id ? "opacity-85" : "opacity-55"}`}>{t.count}</span>}
            </button>
          ))}
        </div>
      </div>

      <TrackTable
        songs={displayed}
        showSource
        emptyText={loading ? "正在聚合搜索…" : "未找到匹配歌曲"}
      />
    </div>
  );
}
