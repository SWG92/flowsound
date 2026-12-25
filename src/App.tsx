import { useCallback, useEffect, useRef, useState } from "react";
import { usePlayerStore } from "@/lib/store";
import { useToastStore } from "@/lib/toast-store";
import { audioPlayer } from "@/lib/audio-player";
import { effectiveLyricTime } from "@/lib/lyric-time";
import { usePlayerRuntime } from "@/hooks/use-player-runtime";
import { getProductProfile } from "@/lib/product-line";
import {
  getDesktopLyricsState,
  pushDesktopLyrics,
  subscribeDesktopLyricsVisible,
  toggleDesktopLyrics,
} from "@/lib/backend";
import { Sidebar } from "@/components/sidebar";
import { AmbientBackdrop } from "@/components/ambient-backdrop";
import { TitleBar } from "@/components/title-bar";
import { PlayerBar } from "@/components/player-bar";
import { FullPlayer } from "@/components/full-player";
import { MiniPlayer } from "@/components/mini-player";
import { QueueDrawer } from "@/components/queue-drawer";
import { EQModal } from "@/components/eq-modal";
import { CommentsModal } from "@/components/comments-modal";
import { ShortcutsModal } from "@/components/shortcuts-modal";
import { DownloadConfirmModal } from "@/components/download-confirm-modal";
import { BatchDownloadProgress } from "@/components/batch-download-progress";
import { WebFloatingLyrics } from "@/components/web-floating-lyrics";
import { ToastViewport } from "@/components/toast";
import { DiscoverView } from "@/views/discover-view";
import { SearchView } from "@/views/search-view";
import { LocalView } from "@/views/local-view";
import { ArtistView } from "@/views/artist-view";
import { AlbumView } from "@/views/album-view";
import { CloudPlaylistView } from "@/views/cloud-playlist-view";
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
  const [webLyricsFallback, setWebLyricsFallback] = useState(false);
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
    let active = true;
    let unsub: (() => void) | undefined;
    void getDesktopLyricsState()
      .then((st) => {
        if (active) setFloatingLyricsOn(st.visible);
      })
      .catch(() => {});
    void subscribeDesktopLyricsVisible((vis) => {
      if (active) setFloatingLyricsOn(vis);
    }).then((fn) => {
      if (active) unsub = fn;
      else fn();
    });
    return () => {
      active = false;
      unsub?.();
    };
  }, [profile.capabilities.nativeFloatingLyrics]);

  const handleToggleFloatingLyrics = useCallback(() => {
    if (profile.capabilities.nativeFloatingLyrics && !webLyricsFallback) {
      void toggleDesktopLyrics()
        .then((visible) => {
          setFloatingLyricsOn(visible);
          if (visible) {
            const s = usePlayerStore.getState();
            const cur = s.currentLyricIndex >= 0 ? s.lyrics[s.currentLyricIndex] : undefined;
            const nxt = s.currentLyricIndex >= 0 ? s.lyrics[s.currentLyricIndex + 1] : s.lyrics[0];
            const rawTime = audioPlayer.hasSource() ? audioPlayer.getCurrentTime() : s.currentTime;
            const lyricTime = effectiveLyricTime(rawTime, s.speed, s.lyricOffset);
            pushDesktopLyrics({
              songName: s.currentSong?.name ?? "",
              artist: s.currentSong?.artists?.map((a) => a.name).join(" / ") ?? "",
              playing: s.isPlaying,
              line: cur?.text ?? "",
              trans: s.lyricTrans ? (cur?.transText ?? "") : "",
              nextLine: nxt?.text ?? "",
              syllables: cur?.syllables,
              endTime: cur?.endTime ?? nxt?.time,
              lyricTime,
              sentAtMs: Date.now(),
              speed: s.speed,
            });
          }
        })
        .catch((err) => {
          useToastStore.getState().showToast(
            err instanceof Error ? err.message : "桌面独立歌词窗打开失败，已切换窗口内悬浮歌词",
            "warning"
          );
          setWebLyricsFallback(true);
          setFloatingLyricsOn(true);
        });
    } else {
      setFloatingLyricsOn((v) => !v);
    }
  }, [profile.capabilities.nativeFloatingLyrics, webLyricsFallback]);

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
    <div className="relative h-screen w-screen flex flex-col overflow-hidden bg-[var(--bg-base)] text-[var(--text-primary)] md:p-2 md:gap-2">
      <AmbientBackdrop />

      {/* 上半部分：悬浮毛玻璃侧栏岛 + 悬浮主内容舞台岛 */}
      <div className="relative z-10 flex-1 min-h-0 flex md:gap-2 overflow-hidden">
        <Sidebar />
        <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden md:rounded-2xl md:border md:border-[var(--border-subtle)] bg-[var(--stage-bg)] backdrop-blur-2xl shadow-xs">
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
            {route === "artist" && <ArtistView />}
            {route === "album" && <AlbumView />}
            {route === "cloud-playlist" && <CloudPlaylistView />}
            {route === "blacklist" && <BlacklistView />}
            {route === "settings" && (
              <SettingsView
                floatingLyricsOn={floatingLyricsOn}
                onToggleFloatingLyrics={handleToggleFloatingLyrics}
                onOpenShortcuts={() => setShortcutsOpen(true)}
              />
            )}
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
        onOpenComments={() => currentSong && setCommentsOpen(true)}
        floatingLyricsOn={floatingLyricsOn}
        onToggleFloatingLyrics={handleToggleFloatingLyrics}
      />
      {(profile.capabilities.inAppFloatingLyrics || webLyricsFallback) && (
        <WebFloatingLyrics open={floatingLyricsOn} onClose={() => setFloatingLyricsOn(false)} />
      )}
      <QueueDrawer />
      {eqOpen && <EQModal onClose={() => setEqOpen(false)} />}
      {commentsOpen && currentSong && (
        <CommentsModal song={currentSong} onClose={() => setCommentsOpen(false)} />
      )}
      {shortcutsOpen && <ShortcutsModal onClose={() => setShortcutsOpen(false)} />}
      <DownloadConfirmModal />
      <BatchDownloadProgress />
      <ToastViewport />
    </div>
  );
}
