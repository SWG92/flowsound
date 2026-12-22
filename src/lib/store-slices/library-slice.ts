import { MAX_HISTORY, STORAGE_KEYS } from "../constants";
import { useToastStore } from "../toast-store";
import { readBlacklist, songKey, type PlayCounts } from "../song-list";
import { scheduleDesktopLibrarySave } from "../desktop-library";
import { writePlaylists, type Playlist } from "../playlists";
import type { Song } from "../types";
import {
  loadBlacklistSongs,
  loadStorage,
  safePlaylists,
  saveStorage,
  stripUrl,
  validSongs,
} from "./persist";
import type { LibrarySlice, SliceCreator } from "./types";

const initFavorites = validSongs(loadStorage(STORAGE_KEYS.favorites, []));
const initHistory = validSongs(loadStorage(STORAGE_KEYS.history, []));
const initPlayCounts = loadStorage<PlayCounts>(STORAGE_KEYS.playCounts, {}) ?? {};

export const createLibrarySlice: SliceCreator<LibrarySlice> = (set, get) => {
  const commitFavorites = (next: Song[]) => {
    saveStorage(STORAGE_KEYS.favorites, next);
    set({
      favoriteSongs: next,
      favorites: next.map((s) => s.id),
      favoriteKeys: next.map(songKey),
    });
    scheduleDesktopLibrarySave();
  };

  return {
    favorites: initFavorites.map((s) => s.id),
    favoriteKeys: initFavorites.map(songKey),
    favoriteSongs: initFavorites,
    blacklist: readBlacklist(),
    blacklistSongs: loadBlacklistSongs(),
    playHistory: initHistory,
    playCounts: initPlayCounts,
    playlists: safePlaylists(),

    toggleFavorite: (song) => {
      const key = songKey(song);
      const exists = get().favoriteKeys.includes(key);
      commitFavorites(
        exists
          ? get().favoriteSongs.filter((s) => songKey(s) !== key)
          : [...get().favoriteSongs, stripUrl(song)]
      );
    },

    setFavoriteMany: (songs, favorite) => {
      const current = get().favoriteSongs;
      const have = new Set(current.map(songKey));
      if (favorite) {
        const toAdd: Song[] = [];
        for (const s of songs) {
          const k = songKey(s);
          if (have.has(k)) continue;
          have.add(k);
          toAdd.push(stripUrl(s));
        }
        if (toAdd.length) commitFavorites([...current, ...toAdd]);
        return toAdd.length;
      }
      const drop = new Set(songs.map(songKey).filter((k) => have.has(k)));
      if (drop.size) commitFavorites(current.filter((s) => !drop.has(songKey(s))));
      return drop.size;
    },

    isFavorite: (song) => get().favoriteKeys.includes(songKey(song)),

    addToBlacklist: (song) => {
      const key = songKey(song);
      const nextIds = [...new Set([...get().blacklist.filter((id) => id !== song.id), key])];
      const nextSongs = get().blacklistSongs.some((s) => songKey(s) === key)
        ? get().blacklistSongs
        : [...get().blacklistSongs, stripUrl(song)];
      saveStorage(STORAGE_KEYS.blacklistSongs, nextSongs);
      saveStorage(STORAGE_KEYS.blacklist, nextIds);
      set({ blacklist: nextIds, blacklistSongs: nextSongs });
      scheduleDesktopLibrarySave();
    },

    removeFromBlacklist: (song) => {
      const key = songKey(song);
      const nextSongs = get().blacklistSongs.filter((s) => songKey(s) !== key);
      const nextIds = get().blacklist.filter((id) => id !== key && id !== song.id);
      saveStorage(STORAGE_KEYS.blacklist, nextIds);
      saveStorage(STORAGE_KEYS.blacklistSongs, nextSongs);
      set({ blacklist: nextIds, blacklistSongs: nextSongs });
      scheduleDesktopLibrarySave();
    },

    clearBlacklist: () => {
      saveStorage(STORAGE_KEYS.blacklist, []);
      saveStorage(STORAGE_KEYS.blacklistSongs, []);
      set({ blacklist: [], blacklistSongs: [] });
      scheduleDesktopLibrarySave();
    },

    addToHistory: (song) => {
      const filtered = get().playHistory.filter((s) => songKey(s) !== songKey(song));
      const next = [stripUrl(song), ...filtered].slice(0, MAX_HISTORY);
      saveStorage(STORAGE_KEYS.history, next);
      set({ playHistory: next });
      scheduleDesktopLibrarySave();
    },

    clearHistory: () => {
      try { localStorage.removeItem(STORAGE_KEYS.history); } catch { /* ignore */ }
      set({ playHistory: [] });
      scheduleDesktopLibrarySave();
    },

    createPlaylist: (rawName) => {
      const name = rawName.trim();
      if (!name) return null;
      if (get().playlists.some((p) => p.name === name)) {
        useToastStore.getState().showToast(`已有名为「${name}」的歌单`, "warning");
        return null;
      }
      const created: Playlist = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        name,
        songs: [],
        createdAt: Date.now(),
      };
      const next = [...get().playlists, created];
      writePlaylists(next);
      set({ playlists: next });
      return created;
    },

    deletePlaylist: (id) => {
      const next = get().playlists.filter((p) => p.id !== id);
      writePlaylists(next);
      set((s) => ({
        playlists: next,
        activePlaylistId: s.activePlaylistId === id ? null : s.activePlaylistId,
      }));
    },

    renamePlaylist: (id, rawName) => {
      const name = rawName.trim();
      if (!name) return false;
      if (get().playlists.some((p) => p.id !== id && p.name === name)) return false;
      const next = get().playlists.map((p) => (p.id === id ? { ...p, name } : p));
      writePlaylists(next);
      set({ playlists: next });
      return true;
    },

    addSongsToPlaylist: (id, songs) => {
      let addedCount = 0;
      const next = get().playlists.map((p) => {
        if (p.id !== id) return p;
        const seen = new Set(p.songs.map(songKey));
        const toAdd: Song[] = [];
        for (const s of songs) {
          const k = songKey(s);
          if (seen.has(k)) continue;
          seen.add(k);
          toAdd.push(stripUrl(s));
        }
        addedCount = toAdd.length;
        return toAdd.length ? { ...p, songs: [...p.songs, ...toAdd] } : p;
      });
      if (addedCount > 0) {
        writePlaylists(next);
        set({ playlists: next });
      }
      return addedCount;
    },

    removeSongFromPlaylist: (id, song) => {
      get().removeSongsFromPlaylist(id, [song]);
    },

    removeSongsFromPlaylist: (id, songs) => {
      const drop = new Set(songs.map(songKey));
      let removed = 0;
      const next = get().playlists.map((p) => {
        if (p.id !== id) return p;
        const kept = p.songs.filter((s) => !drop.has(songKey(s)));
        removed = p.songs.length - kept.length;
        return removed ? { ...p, songs: kept } : p;
      });
      if (removed > 0) {
        writePlaylists(next);
        set({ playlists: next });
      }
      return removed;
    },

    reorderPlaylist: (id, from, to) => {
      const next = get().playlists.map((p) => {
        if (p.id !== id || from < 0 || to < 0 || from === to || from >= p.songs.length || to >= p.songs.length) return p;
        const songs = [...p.songs];
        const [moved] = songs.splice(from, 1);
        songs.splice(to, 0, moved);
        return { ...p, songs };
      });
      writePlaylists(next);
      set({ playlists: next });
    },

    refreshLibraryFromStorage: () => {
      const favs = validSongs(loadStorage(STORAGE_KEYS.favorites, []));
      const hist = validSongs(loadStorage(STORAGE_KEYS.history, []));
      const counts = loadStorage<PlayCounts>(STORAGE_KEYS.playCounts, {}) ?? {};
      set({
        favoriteSongs: favs,
        favorites: favs.map((s) => s.id),
        favoriteKeys: favs.map(songKey),
        playHistory: hist,
        playCounts: counts,
        blacklist: readBlacklist(),
        blacklistSongs: loadBlacklistSongs(),
        playlists: safePlaylists(),
      });
    },
  };
};
