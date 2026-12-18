"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Home, Search, Heart, Clock, ListMusic, Sparkles, Radio,
  Sun, Moon, Settings, Ban, Menu, X, PanelLeftClose, PanelLeftOpen,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { usePlayerStore } from "@/lib/store";
import { LogoBlock, LogoMark } from "@/components/ui/logo";

const NAV_ITEMS = [
  { href: "/", label: "发现音乐", icon: Home },
  { href: "/search", label: "搜索音乐", icon: Search },
  { href: "/daily", label: "每日推荐", icon: Sparkles },
  { href: "/roaming", label: "音乐漫游", icon: Radio },
];

const LIBRARY_ITEMS = [
  { href: "/favorites", label: "我喜欢的", icon: Heart },
  { href: "/history", label: "最近播放", icon: Clock },
  { href: "/playlist", label: "歌单", icon: ListMusic },
  { href: "/blacklist", label: "黑名单", icon: Ban },
];

export function Sidebar() {
  const pathname = usePathname();
  const theme = usePlayerStore((s) => s.theme);
  const setTheme = usePlayerStore((s) => s.setTheme);
  const [compact, setCompact] = useState(false);
  function toggleCompact() {
    setCompact(!compact);
    try { localStorage.setItem("flowsound_compact_nav", compact ? "0" : "1"); } catch { /* 仅本次生效 */ }
  }
  const [mounted, setMounted] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  // 异步置位，避免同步 setState 触发级联渲染告警
  useEffect(() => {
    const t = setTimeout(() => {
      try { setCompact(localStorage.getItem("flowsound_compact_nav") === "1"); } catch { /* 沿用展开布局 */ }
      setMounted(true);
    }, 0);
    return () => clearTimeout(t);
  }, []);

  // 导航后关闭移动抽屉：在各导航链接的 onClick 里直接收起
  // （React 对相同 state 值会自动跳过渲染，桌面端无副作用），不用 effect 监听

  useEffect(() => {
    if (!mobileOpen) return;
    const close = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileOpen(false);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [mobileOpen]);

  const toggleTheme = () => setTheme(theme === "dark" ? "light" : "dark");

  const navContent = (
    <>
      {/* 移动端 Logo + 关闭按钮 */}
      <div className="flex items-center justify-between mb-8 px-2 md:hidden">
        <Link href="/" onClick={() => setMobileOpen(false)}>
          <LogoBlock compact />
        </Link>
        <button aria-label="关闭菜单" onClick={() => setMobileOpen(false)} className="p-1 rounded-lg hover:bg-white/10 cursor-pointer">
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* 桌面端 Logo + 标志语（桌面壳下兼任窗口拖拽区） */}
      <Link href="/" className="fs-sidebar-head hidden md:flex items-center mb-7 px-1">
        <LogoBlock compact />
      </Link>

      <nav className="space-y-1.5 mb-7">
        <p className="text-xs text-muted-foreground px-2 mb-2.5 uppercase tracking-wider">推荐</p>
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = pathname === item.href;
          return (
            <Link title={item.label} aria-label={item.label} aria-current={active ? "page" : undefined} key={item.href} href={item.href} onClick={() => setMobileOpen(false)} className={cn("flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-colors", active ? "bg-primary/15 text-primary font-medium" : "text-muted-foreground hover:text-foreground hover:bg-white/5")}>
              <Icon className="h-4 w-4" />{item.label}
            </Link>
          );
        })}
      </nav>

      <nav className="space-y-1.5 flex-1">
        <p className="text-xs text-muted-foreground px-2 mb-2.5 uppercase tracking-wider">我的音乐</p>
        {LIBRARY_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = pathname === item.href;
          return (
            <Link title={item.label} aria-label={item.label} aria-current={active ? "page" : undefined} key={item.href} href={item.href} onClick={() => setMobileOpen(false)} className={cn("flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-colors", active ? "bg-primary/15 text-primary font-medium" : "text-muted-foreground hover:text-foreground hover:bg-white/5")}>
              <Icon className="h-4 w-4" />{item.label}
            </Link>
          );
        })}
      </nav>

      <div className="border-t border-border/50 pt-4 space-y-1.5">
        <Link aria-current={pathname === "/settings" ? "page" : undefined} aria-label="设置" title="设置" href="/settings" onClick={() => setMobileOpen(false)} className={cn("flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-colors", pathname === "/settings" ? "bg-primary/15 text-primary font-medium" : "text-muted-foreground hover:text-foreground hover:bg-white/5")}>
          <Settings className="h-4 w-4" />设置
        </Link>
        <button aria-label={mounted && theme === "dark" ? "浅色模式" : "深色模式"} title={theme === "dark" ? "浅色模式" : "深色模式"} onClick={toggleTheme} className="flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm text-muted-foreground hover:text-foreground hover:bg-white/5 transition-colors w-full text-left cursor-pointer">
          {mounted ? (theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />) : <div className="h-4 w-4" />}
          {mounted ? (theme === "dark" ? "浅色模式" : "深色模式") : "深色模式"}
        </button>
      </div>
    </>
  );

  return (
    <>
      {/* 桌面端：固定侧栏（高度：12px 顶距 + 播放栏顶边 92px + 12px 呼吸位——
          底边离栏顶一拳距离，既不贴死也不露大块渐变。
          宽度收窄 + 内边距加大：行内容不再贴左、右侧空白收敛，视觉重心居中） */}
      <aside data-compact={compact} className="fs-sidebar hidden md:flex flex-col w-52 shrink-0 glass h-[calc(100dvh-116px)] rounded-[28px] m-3 mr-0 px-5 py-4 overflow-y-auto scrollbar-hide sticky top-3 self-start">
        {compact && <LogoMark className="size-8 mx-auto mb-4 shrink-0" />}
        {navContent}
        <button className="nav-fold" onClick={toggleCompact} title={compact ? "展开侧栏" : "收起侧栏"}
          aria-label={compact ? "展开侧栏" : "收起侧栏"}>
          {compact ? <PanelLeftOpen className="size-4" /> : <PanelLeftClose className="size-4" />}
        </button>
      </aside>

      {/* 移动端：汉堡按钮 */}
      <button
        onClick={() => setMobileOpen(true)}
        className="md:hidden fixed top-1.5 left-3 z-40 p-2 rounded-lg glass cursor-pointer"
        aria-label="打开菜单"
      >
        <Menu className="h-5 w-5" />
      </button>

      {/* 移动端：遮罩 */}
      {mobileOpen && (
        <div className="md:hidden fixed inset-0 z-[70] bg-black/60 backdrop-blur-sm" onClick={() => setMobileOpen(false)} />
      )}

      {/* 移动端：侧滑抽屉 */}
      <aside inert={!mobileOpen} className={cn(
        "md:hidden fixed top-0 left-0 bottom-0 z-[71] w-64 glass p-4 overflow-y-auto transition-transform duration-300",
        mobileOpen ? "translate-x-0" : "-translate-x-full"
      )} style={{ borderRadius: "0 12px 12px 0", paddingTop: "calc(1rem + var(--safe-top))" }}>
        {navContent}
      </aside>
    </>
  );
}