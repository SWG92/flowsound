"use client";

import { useState, useEffect } from "react";
import { Heart } from "lucide-react";
import { LibraryTracks } from "@/components/playlist/library-tracks";
import { usePlayerStore } from "@/lib/store";

export default function FavoritesPage() {
  const songs = usePlayerStore((s) => s.favoriteSongs);
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setMounted(true), 0);
    return () => clearTimeout(t);
  }, []);

  return (
    <div className="flex flex-col flex-1 min-h-0 gap-4">
      <h1 className="text-2xl font-bold flex items-center gap-2">
        <Heart className="size-6 text-red-500 fill-red-500" />
        <span className="gradient-text">我喜欢的</span>
      </h1>
      {mounted && (songs.length ? <LibraryTracks songs={songs} /> : (
        <div className="text-center py-20 text-muted-foreground">
          <Heart className="size-12 mx-auto mb-4 opacity-30" />
          <p className="text-lg mb-2">还没有收藏歌曲</p>
          <p className="text-sm">在搜索或播放时点击心形图标收藏</p>
        </div>
      ))}
    </div>
  );
}
