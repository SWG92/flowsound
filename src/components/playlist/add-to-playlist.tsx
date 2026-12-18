"use client";

import { useEffect, useState } from "react";
import { ListPlus } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { loadPlaylists, subscribePlaylists, writePlaylists } from "@/lib/playlists";
import { missingTracks } from "@/lib/library-tracks";
import type { Song } from "@/lib/types";

function readLists() {
  try { return loadPlaylists(); } catch { return null; }
}

export function AddToPlaylist({ songs, onClose }: { songs: Song[]; onClose: () => void }) {
  const [name, setName] = useState("");
  const [lists, setLists] = useState(readLists);
  const { showToast } = useToast();
  useEffect(() => subscribePlaylists(() => setLists(readLists())), []);

  const add = (id?: string) => {
    const latest = readLists();
    if (!latest) return showToast("无法读取歌单，已保留原数据", "error");
    if (!songs.length) return;
    if (id === undefined) {
      if (!name.trim()) return;
      if (latest.some((list) => list.name === name.trim())) return showToast("已存在同名歌单", "warning");
      id = crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      latest.push({ id, name: name.trim(), songs: [], createdAt: Date.now() });
    }
    const target = latest.find((list) => list.id === id);
    if (!target) return showToast("该歌单已被删除", "warning");
    const added = missingTracks(target.songs, songs);
    if (!added.length) return showToast("所选歌曲已在歌单中", "info");
    target.songs = target.songs.concat(added);
    try {
      writePlaylists(latest);
    } catch {
      return showToast("无法保存歌单，请检查存储权限和剩余空间", "error");
    }
    showToast(`已添加 ${added.length} 首到「${target.name}」`, "success");
    onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="glass">
        <DialogHeader>
          <DialogTitle>添加到歌单</DialogTitle>
          <DialogDescription>已选 {songs.length} 首，自动跳过重复歌曲</DialogDescription>
        </DialogHeader>
        {lists ? (
          <>
            <div className="flex gap-2">
              <Input aria-label="新歌单名称" placeholder="输入新歌单名称" value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) add(); }} />
              <Button disabled={!name.trim() || !songs.length} onClick={() => add()}>创建并添加</Button>
            </div>
            {lists.length > 0 && (
              <div className="max-h-60 overflow-y-auto">
                {lists.map((list) => {
                  const count = missingTracks(list.songs, songs).length;
                  return (
                    <button key={list.id} disabled={!count} onClick={() => add(list.id)}
                      className="flex w-full items-center gap-3 p-3 rounded-lg hover:bg-muted/50 text-sm cursor-pointer disabled:opacity-50 disabled:cursor-default">
                      <ListPlus className="size-4 text-primary shrink-0" />
                      <span className="truncate">{list.name}</span>
                      <span className="ml-auto shrink-0 text-xs text-muted-foreground">{count ? `添加 ${count} 首` : "已添加"}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </>
        ) : <p role="alert">无法读取歌单，已保留原数据。</p>}
      </DialogContent>
    </Dialog>
  );
}
