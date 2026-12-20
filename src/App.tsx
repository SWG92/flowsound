import { useCallback, useRef, useState } from "react";
import { usePlayerStore } from "@/lib/store";
import { usePlayerRuntime } from "@/hooks/use-player-runtime";
import { Sidebar } from "@/components/sidebar";
import { TitleBar } from "@/components/title-bar";
import { PlayerBar } from "@/components/player-bar";
import { FullPlayer } from "@/components/full-player";
import { MiniPlayer } from "@/components/mini-player";
import { QueueDrawer } from "@/components/queue-drawer";
import { EQModal } from "@/components/eq-modal";
import { ShortcutsModal } from "@/components/shortcuts-modal";
import { ToastViewport } from "@/components/toast";
import { DiscoverView } from "@/views/discover-view";
import { SearchView } from "@/views/search-view";
import { LocalView } from "@/views/local-view";
import {
  BlacklistView,
  DailyView,
  FavoritesView,
  HistoryView,
  PlaylistView,
  RoamingView,
} from "@/views/library-view";
import { SettingsView } from "@/views/settings-view";

export function App() {
  const route = usePlayerStore((s) => s.route);
  const miniMode = usePlayerStore((s) => s.miniMode);
  const [eqOpen, setEqOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  const focusSearch = useCallback(() => {
    searchRef.current?.focus();
    searchRef.current?.select();
  }, []);

  const toggleShortcuts = useCallback(() => {
    setShortcutsOpen((v) => !v);
  }, []);

  usePlayerRuntime(focusSearch, toggleShortcuts);

  if (miniMode) {
    return (
      <>
        <MiniPlayer />
        <ToastViewport />
      </>
    );
  }

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-[var(--bg-base)] text-[var(--text-primary)]">
      {/* 上半部分：固定侧栏 + 右侧主视图 */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <Sidebar />
        <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
          <TitleBar searchInputRef={searchRef} />
          <main className="flex-1 min-h-0 overflow-hidden">
            {route === "discover" && <DiscoverView />}
            {route === "search" && <SearchView />}
            {route === "local" && <LocalView />}
            {route === "daily" && <DailyView />}
            {route === "roaming" && <RoamingView />}
            {route === "favorites" && <FavoritesView />}
            {route === "history" && <HistoryView />}
            {route === "playlist" && <PlaylistView />}
            {route === "blacklist" && <BlacklistView />}
            {route === "settings" && <SettingsView />}
          </main>
        </div>
      </div>

      {/* 底部停靠播放栏 */}
      <PlayerBar onOpenEQ={() => setEqOpen(true)} />

      {/* 沉浸全屏播放器 / 播放队列抽屉 / 均衡器弹窗 / 极简提示 */}
      <FullPlayer onOpenEQ={() => setEqOpen(true)} />
      <QueueDrawer />
      {eqOpen && <EQModal onClose={() => setEqOpen(false)} />}
      {shortcutsOpen && <ShortcutsModal onClose={() => setShortcutsOpen(false)} />}
      <ToastViewport />
    </div>
  );
}
