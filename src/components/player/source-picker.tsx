"use client";

import { useState } from "react";
import { ArrowLeftRight, Check, Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { usePlayerStore } from "@/lib/store";
import { PLATFORMS } from "@/lib/platforms/types";

export function SourcePicker({ full = false }: { full?: boolean }) {
  const [open, setOpen] = useState(false);
  const source = usePlayerStore((s) => s.audioSource);
  const pending = usePlayerStore((s) => s.switchingSource);
  const song = usePlayerStore((s) => s.currentSong);
  const loading = usePlayerStore((s) => s.isLoading);
  const switchSource = usePlayerStore((s) => s.switchSource);
  if (!song) return null;
  const active = source ? source.platform || "netease" : null;
  const label = pending ? "换源中" : active ? PLATFORMS[active].name : "选音源";
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <button type="button" aria-label={"切换音源，" + label} title="切换音源" disabled={loading}
        className={"shrink-0 inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-[11px] cursor-pointer " +
          (full ? "bg-white/15 text-white" : "bg-primary/10 text-primary hover:bg-primary/20")}
        onClick={() => { usePlayerStore.getState().setShowQueue(false); setOpen(true); }}>
        {pending ? <Loader2 className="size-3 animate-spin" /> : <ArrowLeftRight className="size-3" />}
        {label}
      </button>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>切换音源</DialogTitle>
          <DialogDescription>「{song.name}」按歌名和歌手匹配，切换后保留进度与收藏。</DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          {Object.values(PLATFORMS).map(({ id, name, color }) => (
            <button key={id} type="button" disabled={loading || (active === id && !pending)}
              className="flex items-center gap-3 px-4 py-3 rounded-xl bg-foreground/5 enabled:cursor-pointer enabled:hover:bg-primary/10"
              onClick={() => { void switchSource(active === id || pending === id ? null : id); setOpen(false); }}>
              <span className={"size-2 rounded-full " + color} />{name}
              {id === (song.platform || "netease") && <span className="text-xs text-muted-foreground">原平台</span>}
              {pending === id ? <span className="ml-auto text-xs">取消切换</span> :
                active === id && <Check aria-label="当前音源" className="size-4 text-primary ml-auto" />}
            </button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
