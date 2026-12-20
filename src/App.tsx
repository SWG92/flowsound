import { useCallback, useEffect, useRef, useState } from "react";
import { usePlayerStore } from "@/lib/store";
import { usePlayerRuntime } from "@/hooks/use-player-runtime";
import { getProductProfile } from "@/lib/product-line";
import { subscribeDesktopLyricsVisible, toggleDesktopLyrics } from "@/lib/backend";
import { Sidebar } from "@/components/sidebar";
import { TitleBar } from "@/components/title-bar";
import { PlayerBar } from "@/components/player-bar";
import { FullPlayer } from "@/components/full-player";
import { MiniPlayer } from "@/components/mini-player";
import { QueueDrawer } from "@/components/queue-drawer";
import { EQModal } from "@/components/eq-modal";
import { CommentsModal } from "@/components/comments-modal";
import { ShortcutsModal } from "@/components/shortcuts-modal";
import { WebFloatingLyrics } from "@/components/web-floating-lyrics";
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
  const currentSong = usePlayerStore((s) => s.currentSong);
  const [eqOpen, setEqOpen] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [floatingLyricsOn, setFloatingLyricsOn] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  const profile = getProductProfile();

  const focusSearch = useCallback(() => {
    searchRef.current?.focus();
    searchRef.current?.select();
  }, []);

  const toggleShortcuts = useCallback(() => {
    setShortcutsOpen((v) => !v);
  }, []);

  useEffect(() => {
    if (!profile.capabilities.nativeFloatingLyrics) return;
    let unsub: (() => void) | undefined;
    void subscribeDesktopLyricsVisible(setFloatingLyricsOn).then((fn) => { unsub = fn; });
    return () => { unsub?.(); };
  }, [profile.capabilities.nativeFloatingLyrics]);

  const handleToggleFloatingLyrics = useCallback(() => {
    if (profile.capabilities.nativeFloatingLyrics) {
      void toggleDesktopLyrics().then(setFloatingLyricsOn);
    } else {
      setFloatingLyricsOn((v) => !v);
    }
  }, [profile.capabilities.nativeFloatingLyrics]);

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
      <PlayerBar
        onOpenEQ={() => setEqOpen(true)}
        onOpenComments={() => currentSong && setCommentsOpen(true)}
        floatingLyricsOn={floatingLyricsOn}
        onToggleFloatingLyrics={handleToggleFloatingLyrics}
      />

      {/* 沉浸全屏播放器 / 网页端悬浮歌词 / 播放队列抽屉 / 均衡器 / 乐评 / 快捷键 / 极简提示 */}
      <FullPlayer
        onOpenEQ={() => setEqOpen(true)}
        floatingLyricsOn={floatingLyricsOn}
        onToggleFloatingLyrics={handleToggleFloatingLyrics}
      />
      {profile.capabilities.inAppFloatingLyrics && (
        <WebFloatingLyrics open={floatingLyricsOn} onClose={() => setFloatingLyricsOn(false)} />
      )}
      <QueueDrawer />
      {eqOpen && <EQModal onClose={() => setEqOpen(false)} />}
      {commentsOpen && currentSong && (
        <CommentsModal song={currentSong} onClose={() => setCommentsOpen(false)} />
      )}
      {shortcutsOpen && <ShortcutsModal onClose={() => setShortcutsOpen(false)} />}
      <ToastViewport />
    </div>
  );
}
