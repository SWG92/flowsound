import { useState } from "react";
import {
  Compass,
  Sparkles,
  Radio,
  Heart,
  HardDrive,
  Clock,
  Ban,
  ListMusic,
  Plus,
  Settings,
  Sun,
  Moon,
  ChevronsLeft,
  ChevronsRight,
  Check,
  X,
} from "lucide-react";
import { usePlayerStore } from "@/lib/store";
import { isTauri, windowStartDragging } from "@/lib/backend";
import brandIcon from "@/assets/brand-icon.png";
import type { AppRoute } from "@/lib/types";

const DISCOVER_ITEMS: { route: AppRoute; label: string; icon: typeof Compass }[] = [
  { route: "discover", label: "发现", icon: Compass },
  { route: "daily", label: "每日推荐", icon: Sparkles },
  { route: "roaming", label: "漫游电台", icon: Radio },
];

const LIBRARY_ITEMS: { route: AppRoute; label: string; icon: typeof Heart }[] = [
  { route: "favorites", label: "我喜欢的", icon: Heart },
  { route: "local", label: "本地与下载", icon: HardDrive },
  { route: "history", label: "最近播放", icon: Clock },
  { route: "blacklist", label: "黑名单", icon: Ban },
];

export function Sidebar() {
  const route = usePlayerStore((s) => s.route);
  const activePlaylistId = usePlayerStore((s) => s.activePlaylistId);
  const navigate = usePlayerStore((s) => s.navigate);
  const playlists = usePlayerStore((s) => s.playlists);
  const createPlaylist = usePlayerStore((s) => s.createPlaylist);
  const localCount = usePlayerStore((s) => s.localSongs.length + s.downloads.length);
  const favCount = usePlayerStore((s) => s.favoriteSongs.length);
  const theme = usePlayerStore((s) => s.theme);
  const setTheme = usePlayerStore((s) => s.setTheme);

  const [compact, setCompact] = useState(() => {
    try { return localStorage.getItem("flowsound_compact_nav") === "1"; } catch { return false; }
  });
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");

  const toggleCompact = () => {
    const next = !compact;
    setCompact(next);
    try { localStorage.setItem("flowsound_compact_nav", next ? "1" : "0"); } catch { /* ignore */ }
  };

  const handleCreate = () => {
    const created = createPlaylist(newName);
    if (created) {
      setNewName("");
      setCreating(false);
      navigate("playlist", { playlistId: created.id });
    }
  };

  const navBtn = (active: boolean) =>
    `relative w-full flex items-center gap-2.5 h-9.5 px-3 rounded-xl text-[13px] transition-all duration-150 cursor-pointer ${
      compact ? "justify-center px-0" : ""
    } ${
      active
        ? "bg-[var(--accent-soft)] text-[var(--accent)] font-semibold ring-1 ring-inset ring-[var(--accent)]/25"
        : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] font-medium"
    }`;

  const activePill = (active: boolean) =>
    active && !compact ? (
      <span
        aria-hidden="true"
        className="absolute left-1 top-2 bottom-2 w-[3px] rounded-full bg-[var(--accent)]"
      />
    ) : null;

  return (
    <aside
      data-compact={compact}
      className={`shrink-0 h-full flex flex-col border-r md:border border-[var(--border-subtle)] md:rounded-2xl bg-[var(--bg-sidebar)] backdrop-blur-2xl shadow-xs transition-[width] duration-200 ${
        compact ? "w-[64px]" : "w-[218px]"
      }`}
    >
      {/* 顶部品牌栏（桌面端空白处可拖动窗口） */}
      <div
        className={`h-[56px] shrink-0 flex items-center ${compact ? "justify-center px-2 gap-1" : "justify-between px-4"}`}
        onMouseDown={(e) => {
          if (!isTauri()) return;
          if ((e.target as HTMLElement).closest("button")) return;
          if (e.buttons === 1) void windowStartDragging();
        }}
      >
        {!compact ? (
          <>
            <button
              type="button"
              onClick={() => navigate("discover")}
              className="flex items-center gap-2.5 cursor-pointer group"
            >
              <img
                src={brandIcon}
                alt="FlowSound"
                className="size-7 rounded-[9px] shadow-sm group-hover:scale-105 transition-transform"
              />
              <span className="text-[15px] font-bold tracking-tight text-[var(--text-primary)]">
                FlowSound
              </span>
            </button>
            <button
              type="button"
              onClick={toggleCompact}
              title="收起侧栏"
              aria-label="收起侧栏"
              className="size-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] hover:border-[var(--border-strong)] grid place-items-center text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-all cursor-pointer"
            >
              <ChevronsLeft className="size-3.5" strokeWidth={2} />
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={toggleCompact}
            title="展开侧栏"
            aria-label="展开侧栏"
            className="group relative size-9 rounded-xl grid place-items-center hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
          >
            <img
              src={brandIcon}
              alt="FlowSound"
              className="size-7 rounded-[9px] shadow-sm group-hover:opacity-0 transition-opacity"
            />
            <ChevronsRight
              className="size-4 absolute text-[var(--text-primary)] opacity-0 group-hover:opacity-100 transition-opacity"
              strokeWidth={2}
            />
          </button>
        )}
      </div>

      {/* 主导航滚动区 */}
      <div className="flex-1 overflow-y-auto no-scrollbar px-2.5 py-3 space-y-6">
        <section>
          {!compact && (
            <p className="px-3 mb-2 text-[11px] font-semibold tracking-wider text-[var(--text-muted)]">
              发现
            </p>
          )}
          <div className="space-y-1">
            {DISCOVER_ITEMS.map(({ route: r, label, icon: Icon }) => {
              const active = route === r;
              return (
                <button
                  key={r}
                  type="button"
                  title={label}
                  aria-current={active ? "page" : undefined}
                  onClick={() => navigate(r)}
                  className={navBtn(active)}
                >
                  {activePill(active)}
                  <Icon className="size-4 shrink-0" />
                  {!compact && <span className="truncate">{label}</span>}
                </button>
              );
            })}
          </div>
        </section>

        <section>
          {!compact && (
            <p className="px-3 mb-2 text-[11px] font-semibold tracking-wider text-[var(--text-muted)]">
              资料库
            </p>
          )}
          <div className="space-y-1">
            {LIBRARY_ITEMS.map(({ route: r, label, icon: Icon }) => {
              const active = route === r;
              const badge = r === "favorites" ? favCount : r === "local" ? localCount : 0;
              return (
                <button
                  key={r}
                  type="button"
                  title={label}
                  aria-current={active ? "page" : undefined}
                  onClick={() => navigate(r)}
                  className={navBtn(active)}
                >
                  {activePill(active)}
                  <Icon className="size-4 shrink-0" />
                  {!compact && (
                    <>
                      <span className="truncate flex-1 text-left">{label}</span>
                      {badge > 0 && (
                        <span className={`text-[11px] tabular-nums ${active ? "opacity-80" : "opacity-55"}`}>
                          {badge}
                        </span>
                      )}
                    </>
                  )}
                </button>
              );
            })}
          </div>
        </section>

        {/* 自建歌单 */}
        {!compact && (
          <section>
            <div className="flex items-center justify-between px-3 mb-2">
              <button
                type="button"
                onClick={() => navigate("playlist", { playlistId: null })}
                className="text-[11px] font-semibold tracking-wider text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
              >
                歌单 {playlists.length > 0 ? `· ${playlists.length}` : ""}
              </button>
              <button
                type="button"
                title="新建歌单"
                onClick={() => setCreating((v) => !v)}
                className="size-6 rounded-md grid place-items-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
              >
                <Plus className="size-3.5" />
              </button>
            </div>

            {creating && (
              <div className="flex items-center gap-1.5 px-1 mb-2">
                <input
                  autoFocus
                  type="text"
                  value={newName}
                  placeholder="新歌单名…"
                  onChange={(e) => setNewName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.nativeEvent.isComposing) handleCreate();
                    if (e.key === "Escape") { setCreating(false); setNewName(""); }
                  }}
                  className="flex-1 min-w-0 h-8 px-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--accent)]/60 ring-2 ring-[var(--accent)]/15 text-xs outline-none"
                />
                <button
                  type="button"
                  onClick={handleCreate}
                  className="size-8 rounded-lg grid place-items-center bg-[var(--accent)] text-[var(--accent-fg)] hover:brightness-105 cursor-pointer shrink-0 transition-all"
                  aria-label="确认创建"
                >
                  <Check className="size-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => { setCreating(false); setNewName(""); }}
                  className="size-8 rounded-lg grid place-items-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer shrink-0 transition-colors"
                  aria-label="取消"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            )}

            <div className="space-y-1">
              {playlists.map((p) => {
                const active = route === "playlist" && activePlaylistId === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    title={p.name}
                    onClick={() => navigate("playlist", { playlistId: p.id })}
                    className={navBtn(active)}
                  >
                    {activePill(active)}
                    <ListMusic className={`size-3.5 shrink-0 ${active ? "opacity-100" : "opacity-75"}`} />
                    <span className="truncate flex-1 text-left">{p.name}</span>
                    <span className={`text-[11px] tabular-nums ${active ? "opacity-80" : "opacity-50"}`}>
                      {p.songs.length}
                    </span>
                  </button>
                );
              })}
              {playlists.length === 0 && !creating && (
                <button
                  type="button"
                  onClick={() => setCreating(true)}
                  className="w-full px-3 py-2 rounded-xl text-xs text-[var(--text-muted)] hover:text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] text-left cursor-pointer transition-colors"
                >
                  + 创建第一个歌单
                </button>
              )}
            </div>
          </section>
        )}
      </div>

      {/* 底部固定操作 */}
      <div className="shrink-0 p-2.5 border-t border-[var(--border-subtle)]/70 space-y-1">
        <button
          type="button"
          title="音源与设置"
          aria-current={route === "settings" ? "page" : undefined}
          onClick={() => navigate("settings")}
          className={navBtn(route === "settings")}
        >
          {activePill(route === "settings")}
          <Settings className="size-4 shrink-0" />
          {!compact && <span>音源与设置</span>}
        </button>
        <button
          type="button"
          title={theme === "dark" ? "切换到浅色" : "切换到深色"}
          onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
          className={navBtn(false)}
        >
          {theme === "dark" ? <Sun className="size-4 shrink-0" /> : <Moon className="size-4 shrink-0" />}
          {!compact && <span>{theme === "dark" ? "浅色外观" : "深色外观"}</span>}
        </button>
      </div>
    </aside>
  );
}
