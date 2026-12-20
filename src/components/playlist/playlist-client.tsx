"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { ListMusic, Plus, Music2, X, Pencil, Play } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { LibraryTracks } from "@/components/playlist/library-tracks";
import { playAll } from "@/lib/play-all";
import { useToast } from "@/components/ui/toast";
import { loadPlaylists, subscribePlaylists, writePlaylists, type Playlist } from "@/lib/playlists";
import { songKey, playableSongs } from "@/lib/song-list";
import { usePlayerStore } from "@/lib/store";
import { coverImage, fallbackCover, getCoverUrl } from "@/lib/utils";
import type { Song } from "@/lib/types";

export function PlaylistClient({ initialId = null }: { initialId?: string | null }) {
  const router = useRouter();
  // 挂载后再读取 localStorage，避免 SSR/CSR 首帧不一致导致 hydration 报错
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [activeId, setActiveId] = useState<string | null>(initialId);
  const [prevInitial, setPrevInitial] = useState<string | null>(initialId);
  if (initialId !== prevInitial) {
    setPrevInitial(initialId);
    setActiveId(initialId);
  }
  const [newName, setNewName] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const blacklist = usePlayerStore((s) => s.blacklist);
  const { showToast } = useToast();

  useEffect(() => {
    const refresh = () => {
      try { setPlaylists(loadPlaylists()); }
      catch { showToast("无法读取歌单，已保留原数据", "error"); }
    };
    const unsubscribe = subscribePlaylists(refresh);
    const t = setTimeout(refresh, 0);
    return () => { clearTimeout(t); unsubscribe(); };
  }, [showToast]);

  const savePlaylists = (updated: Playlist[]) => {
    try {
      // 同一页也可能通过队列面板新建歌单，避免用旧快照覆盖更新。
      const latest = loadPlaylists();
      if (JSON.stringify(latest) !== JSON.stringify(playlists)) {
        setPlaylists(latest);
        showToast("歌单已变化，请核对后重试", "warning");
        return false;
      }
      writePlaylists(updated);
      return true;
    } catch {
      showToast("无法保存歌单，请检查浏览器存储权限和空间", "error");
      return false;
    }
  };

  const activePlaylist = playlists.find((p) => p.id === activeId);

  const handleCreate = () => {
    const name = newName.trim();
    if (!name) return;
    if (playlists.some((p) => p.name === name)) {
      showToast(`已有名为「${name}」的歌单`, "error");
      return;
    }
    const newPlaylist: Playlist = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name,
      songs: [],
      createdAt: Date.now(),
    };
    const updated = [...playlists, newPlaylist];
    if (!savePlaylists(updated)) return;
    setNewName("");
    setDialogOpen(false);
    showToast(`歌单「${name}」已创建`, "success");
  };

  const handleDelete = (id: string) => {
    setDeleteId(id);
  };

  const confirmDelete = () => {
    if (!deleteId) return;
    const deleted = playlists.find((p) => p.id === deleteId);
    const updated = playlists.filter((p) => p.id !== deleteId);
    if (!savePlaylists(updated)) return;
    if (activeId === deleteId) {
      setActiveId(null);
      if (initialId) router.replace("/playlist");
    }
    setDeleteId(null);
    if (deleted) {
      showToast(`歌单「${deleted.name}」已删除`, "info");
    }
  };

  const handleRemoveFromPlaylist = (song: Song) => {
    if (!activePlaylist) return;
    const updated = playlists.map((p) =>
      p.id === activePlaylist.id
        ? { ...p, songs: p.songs.filter((s) => songKey(s) !== songKey(song)) }
        : p
    );
    if (!savePlaylists(updated)) return;
    showToast("已从歌单移除");
  };

  const [renameId, setRenameId] = useState<string | null>(null);
  const [renameName, setRenameName] = useState("");

  const handleRename = () => {
    if (!renameId || !renameName.trim()) return;
    if (playlists.some((p) => p.id !== renameId && p.name === renameName.trim())) {
      showToast("已存在同名歌单", "error");
      return;
    }
    const updated = playlists.map((p) =>
      p.id === renameId ? { ...p, name: renameName.trim() } : p
    );
    if (!savePlaylists(updated)) return;
    showToast(`已重命名为「${renameName.trim()}」`, "success");
    setRenameId(null);
    setRenameName("");
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2 items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <ListMusic className="h-6 w-6 text-primary" />
            <span className="gradient-text">我的歌单</span>
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            创建和管理你的歌单
          </p>
        </div>
        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogTrigger className="cursor-pointer inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 transition-colors">
            <Plus className="h-4 w-4" />
            新建歌单
          </DialogTrigger>
          <DialogContent className="glass">
            <DialogHeader>
              <DialogTitle>新建歌单</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 pt-2">
              <Input
                placeholder="输入歌单名称..."
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                onKeyDown={(e) => !e.nativeEvent.isComposing && e.key === "Enter" && handleCreate()}
              />
              <Button
                onClick={handleCreate}
                className="w-full cursor-pointer"
                disabled={!newName.trim()}
              >
                创建
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      {activePlaylist ? (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2 items-center justify-between">
            <div>
              <h2 className="text-lg break-all font-semibold">{activePlaylist.name}</h2>
            </div>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setRenameId(activePlaylist.id);
                  setRenameName(activePlaylist.name);
                }}
                className="cursor-pointer"
              >
                <Pencil className="h-4 w-4 mr-1.5" />
                重命名
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setActiveId(null);
                  if (initialId) router.replace("/playlist");
                }}
                className="cursor-pointer"
              >
                返回
              </Button>
            </div>
          </div>
          {activePlaylist.songs.length ? (
            <LibraryTracks
              key={activePlaylist.id}
              songs={activePlaylist.songs}
              playlistId={activePlaylist.id}
              onRemoveFromPlaylist={handleRemoveFromPlaylist}
              onReorder={(from, to) => {
                if (from < 0 || to < 0 || from === to) return;
                const songs = [...activePlaylist.songs];
                const [moved] = songs.splice(from, 1);
                songs.splice(to, 0, moved);
                savePlaylists(playlists.map((p) => p.id === activePlaylist.id ? { ...p, songs } : p));
              }}
            />
          ) : (
            <div className="text-center py-20 text-muted-foreground">
              <Music2 className="h-12 w-12 mx-auto mb-4 opacity-30" />
              <p className="text-lg mb-2">歌单还是空的</p>
              <p className="text-sm">搜索歌曲后添加到歌单</p>
            </div>
          )}
        </div>
      ) : playlists.length > 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {playlists.map((playlist) => (
            <Card
              key={playlist.id}
              className="glass cursor-pointer hover:scale-[1.02] transition-transform relative group"
              onClick={() => { setActiveId(playlist.id); }}
            >
              <CardContent className="p-5">
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`删除歌单 ${playlist.name}`}
                  className="absolute top-2 right-2 h-6 w-6 md:opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity cursor-pointer"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleDelete(playlist.id);
                  }}
                >
                  <X className="h-3 w-3" />
                </Button>
                {playlist.songs.length > 0 && (
                  <Button
                    variant="secondary"
                    size="icon"
                    className="absolute bottom-3 right-3 w-9 h-9 rounded-full md:opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity cursor-pointer shadow-md"
                    onClick={(e) => {
                      e.stopPropagation();
                      playAll(playlist.songs);
                    }}
                    title="播放全部"
                  >
                    <Play className="h-4 w-4" />
                  </Button>
                )}
                <div className="flex items-center gap-3 mb-3">
                  {getCoverUrl(playlist.songs[0]) ? (
                    <img
                      src={coverImage(playlist.songs[0], 120)}
                      onError={fallbackCover}
                      alt={playlist.name}
                      loading="lazy"
                      decoding="async"
                      className="w-12 h-12 rounded-lg object-cover"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-lg bg-primary/10 flex items-center justify-center">
                      <Music2 className="h-6 w-6 text-primary" />
                    </div>
                  )}
                  <div className="min-w-0 pr-6">
                    <h3 className="font-semibold">
                      <button className="max-w-full truncate cursor-pointer" onClick={() => setActiveId(playlist.id)}>{playlist.name}</button>
                    </h3>
                    <p className="text-xs text-muted-foreground">
                      {playableSongs(playlist.songs, blacklist).length} 首可播放
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : (
        <div className="text-center py-20 text-muted-foreground">
          <ListMusic className="h-12 w-12 mx-auto mb-4 opacity-30" />
          <p className="text-lg mb-2">还没有歌单</p>
          <p className="text-sm">点击上方按钮创建你的第一个歌单</p>
        </div>
      )}

      {/* 删除确认弹窗 */}
      <Dialog open={!!deleteId} onOpenChange={() => setDeleteId(null)}>
        <DialogContent className="glass">
          <DialogHeader>
            <DialogTitle>确认删除</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            确定要删除歌单「{playlists.find((p) => p.id === deleteId)?.name}
            」吗？此操作不可撤销。
          </p>
          <div className="flex gap-2 justify-end pt-2">
            <Button
              variant="ghost"
              onClick={() => setDeleteId(null)}
              className="cursor-pointer"
            >
              取消
            </Button>
            <Button
              variant="destructive"
              onClick={confirmDelete}
              className="cursor-pointer"
            >
              删除
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* 重命名歌单弹窗 */}
      <Dialog open={!!renameId} onOpenChange={() => setRenameId(null)}>
        <DialogContent className="glass">
          <DialogHeader>
            <DialogTitle>重命名歌单</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 pt-2">
            <Input
              placeholder="输入新的歌单名称..."
              value={renameName}
              onChange={(e) => setRenameName(e.target.value)}
              onKeyDown={(e) => !e.nativeEvent.isComposing && e.key === "Enter" && handleRename()}
              autoFocus
            />
            <Button
              onClick={handleRename}
              className="w-full cursor-pointer"
              disabled={!renameName.trim()}
            >
              保存
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
