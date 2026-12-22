import type { NavEntry, NavigationSlice, SliceCreator } from "./types";

export const createNavigationSlice: SliceCreator<NavigationSlice> = (set, get) => ({
  route: "discover",
  activePlaylistId: null,
  searchQuery: "",
  navStack: [{ route: "discover" }],
  navPos: 0,

  navigate: (route, opts) => {
    const entry: NavEntry = {
      route,
      playlistId: opts?.playlistId ?? (route === "playlist" ? null : undefined),
      query: opts?.query,
    };
    const { navStack, navPos } = get();
    const cur = navStack[navPos];
    if (cur && cur.route === entry.route && cur.playlistId === entry.playlistId && cur.query === entry.query) {
      return;
    }
    const nextStack = [...navStack.slice(0, navPos + 1), entry].slice(-40);
    set({
      route,
      activePlaylistId: opts?.playlistId !== undefined ? opts.playlistId : route === "playlist" ? null : get().activePlaylistId,
      searchQuery: opts?.query !== undefined ? opts.query : get().searchQuery,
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
      navPos: pos,
    });
  },
});
