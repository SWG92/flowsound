"use client";

import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { usePlayerStore } from "@/lib/store";
import { Sidebar } from "./sidebar";
import { TopNav } from "./top-nav";
// PlayerBar / PlayQueue 依赖 Zustand persist（客户端 hydration 前从 localStorage 恢复快照），
// SSR 时 store 为空 → return null，客户端 hydrate 后有快照 → 渲染完整组件，DOM 结构不一致触发 hydration mismatch。
// 用 ssr:false 让它们完全不参与 SSR，hydration 后再挂载。
const PlayerBar = dynamic(() => import("@/components/player/player-bar").then((m) => m.PlayerBar), { ssr: false });
const PlayQueue = dynamic(() => import("@/components/player/queue").then((m) => m.PlayQueue), { ssr: false });
const DesktopWindowControls = dynamic(() => import("@/components/electron/desktop-title-bar").then((m) => m.DesktopWindowControls), { ssr: false });
import { useNavTracker } from "@/hooks/use-nav-tracker";
import { cn } from "@/lib/utils";

/** flex 填充页：内层给确定高度（h-full），页面自身不滚、歌单内部滚。
    其余页（设置/歌单/黑名单/歌手/专辑等长内容页）：内层 min-h-full，
    内容撑高后由面板滚动，底部 padding 保证滚到头仍停在播放栏上方 */
const FILL_PATHS = new Set(["/", "/search", "/roaming", "/history", "/favorites", "/daily"]);

export function ConditionalLayout({ children }: { children: React.ReactNode }) {
  useNavTracker();
  const queueOpen = usePlayerStore((s) => s.showQueue);
  const pathname = usePathname();
  const fill = FILL_PATHS.has(pathname);
  return (
    <>
      {/* 桌面壳窗口控制按钮（悬浮右上，浏览器端不渲染） */}
      <DesktopWindowControls />
      <Sidebar />
      <main className="min-w-0 flex-1 flex flex-col overflow-hidden">
        <TopNav />
        <div className="fs-workspace flex-1 overflow-y-auto">
          <div
            className={cn(
              "flex flex-col max-w-[1500px] mx-auto px-3 md:px-6 xl:px-8 pt-2 md:pt-3 pb-[calc(104px_+_var(--safe-bottom))]",
              fill ? "h-full min-h-[480px]" : "min-h-full"
            )}
          >
            {children}
          </div>
        </div>
      </main>
      <PlayerBar />
      {queueOpen && <PlayQueue />}
    </>
  );
}
