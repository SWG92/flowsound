import type { NavEntry, NavigationSlice, SliceCreator } from "./types";

function sameTargetKey(a?: { id?: string | number; name?: string } | null, b?: { id?: string | number; name?: string } | null): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return (a.id ?? "") === (b.id ?? "") && (a.name ?? "") === (b.name ?? "");
}

export const createNavigationSlice: SliceCreator<NavigationSlice> = (set, get) => ({
  route: "discover",
  activePlaylistId: null,
  searchQuery: "",
  activeArtist: null,
  activeAlbum: null,
  activeCloudPlaylist: null,
  navStack: [{ route: "discover" }],
  navPos: 0,

  navigate: (route, opts) => {
    const entry: NavEntry = {
      route,
      playlistId: opts?.playlistId ?? (route === "playlist" ? null : undefined),
      query: opts?.query,
      artist: opts?.artist !== undefined ? opts.artist : route === "artist" ? get().activeArtist : undefined,
      album: opts?.album !== undefined ? opts.album : route === "album" ? get().activeAlbum : undefined,
      cloudPlaylist:
        opts?.cloudPlaylist !== undefined
          ? opts.cloudPlaylist
          : route === "cloud-playlist"
            ? get().activeCloudPlaylist
            : undefined,
    };
    const { navStack, navPos } = get();
    const cur = navStack[navPos];
    if (
      cur &&
      cur.route === entry.route &&
      cur.playlistId === entry.playlistId &&
      cur.query === entry.query &&
      sameTargetKey(cur.artist, entry.artist) &&
      sameTargetKey(cur.album, entry.album) &&
      sameTargetKey(cur.cloudPlaylist, entry.cloudPlaylist)
    ) {
      return;
    }
    const nextStack = [...navStack.slice(0, navPos + 1), entry].slice(-40);
    set({
      route,
      activePlaylistId: opts?.playlistId !== undefined ? opts.playlistId : route === "playlist" ? null : get().activePlaylistId,
      searchQuery: opts?.query !== undefined ? opts.query : get().searchQuery,
      activeArtist: opts?.artist !== undefined ? opts.artist : get().activeArtist,
      activeAlbum: opts?.album !== undefined ? opts.album : get().activeAlbum,
      activeCloudPlaylist: opts?.cloudPlaylist !== undefined ? opts.cloudPlaylist : get().activeCloudPlaylist,
      navStack: nextStack,
      navPos: nextStack.length - 1,
    });
  },

  goBack: () => {
    const { navStack, navPos } = get();
    if (navPos <= 0) return;
    const pos = navPos - 1;
    const entry = navStack[pos];
    set({
      route: entry.route,
      activePlaylistId: entry.playlistId ?? null,
      searchQuery: entry.query ?? get().searchQuery,
      activeArtist: entry.artist !== undefined ? entry.artist : get().activeArtist,
      activeAlbum: entry.album !== undefined ? entry.album : get().activeAlbum,
      activeCloudPlaylist: entry.cloudPlaylist !== undefined ? entry.cloudPlaylist : get().activeCloudPlaylist,
      navPos: pos,
    });
  },

  goForward: () => {
    const { navStack, navPos } = get();
    if (navPos >= navStack.length - 1) return;
    const pos = navPos + 1;
    const entry = navStack[pos];
    set({
      route: entry.route,
      activePlaylistId: entry.playlistId ?? null,
      searchQuery: entry.query ?? get().searchQuery,
      activeArtist: entry.artist !== undefined ? entry.artist : get().activeArtist,
      activeAlbum: entry.album !== undefined ? entry.album : get().activeAlbum,
      activeCloudPlaylist: entry.cloudPlaylist !== undefined ? entry.cloudPlaylist : get().activeCloudPlaylist,
      navPos: pos,
    });
  },
});
