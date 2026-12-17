"use client";

import { useState, useEffect, type ReactNode } from "react";
import { Monitor, Laptop, Database, Sun, Moon, RefreshCw, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { getDesktop } from "@/lib/desktop";
import { Button } from "@/components/ui/button";
import { usePlayerStore } from "@/lib/store";
import { useToast } from "@/components/ui/toast";
import { APP_INFO, PERFORMANCE_KEY, STORAGE_KEYS } from "@/lib/constants";
import { ExportLibraryButton, ImportLibraryButton } from "@/components/settings/library-transfer";
import { clearApiCache } from "@/lib/api";

// 主题色预设（与 store 的 ThemePreset 对应；dot 为设置页色板小圆点的渐变）
const THEME_PRESETS: { id: "aurora" | "sunset" | "ocean"; label: string; dot: string }[] = [
  { id: "aurora", label: "治愈紫", dot: "linear-gradient(135deg, oklch(0.62 0.14 280), oklch(0.62 0.1 330))" },
  { id: "sunset", label: "治愈橙", dot: "linear-gradient(135deg, oklch(0.62 0.14 55), oklch(0.62 0.1 25))" },
  { id: "ocean", label: "科技蓝", dot: "linear-gradient(135deg, oklch(0.62 0.14 255), oklch(0.62 0.1 200))" },
];

/** 设置分组：安静的小标题 + 玻璃卡片（与全局材质一致，分组靠行分隔线表达） */
function Section({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children: ReactNode }) {
  return (
    <section className="glass rounded-2xl p-5">
      <h2 className="flex items-center gap-1.5 text-xs font-medium tracking-widest text-muted-foreground mb-1">
        <Icon className="h-3.5 w-3.5" />
        {title}
      </h2>
      {children}
    </section>
  );
}

/** 统一设置行：左侧标题+描述、右侧控件（黄金法则：一致性——所有行同一节奏） */
function Row({ title, desc, children, first }: { title: string; desc?: string; children: ReactNode; first?: boolean }) {
  return (
    <div className={cn("flex flex-col items-start gap-2.5 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4", !first && "border-t border-border/40")}>
      <div className="min-w-0">
        <p className="text-sm font-medium">{title}</p>
        {desc && <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">{desc}</p>}
      </div>
      <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2 max-sm:[&_button]:min-h-9">{children}</div>
    </div>
  );
}

export default function SettingsPage() {
  const theme = usePlayerStore((s) => s.theme);
  const setTheme = usePlayerStore((s) => s.setTheme);
  const themePreset = usePlayerStore((s) => s.themePreset);
  const setThemePreset = usePlayerStore((s) => s.setThemePreset);
  const { showToast } = useToast();
  // 音质等偏好存在 localStorage，服务端渲染时只能拿到默认值；
  // 挂载后再显示客户端状态，避免 hydration 不匹配（异步置位以满足 set-state-in-effect 规则）
  const [mounted, setMounted] = useState(false);
  const [performanceOn, setPerformanceOn] = useState(false);
  // 桌面壳（Electron）专属：版本显示 / 检查更新 / 关闭行为偏好
  const [deskVersion, setDeskVersion] = useState<string | null>(null);
  const [updateMsg, setUpdateMsg] = useState("");
  const [updateReady, setUpdateReady] = useState(false);
  const [closeAction, setCloseActionState] = useState<"tray" | "exit">("tray");
  useEffect(() => {
    const d = getDesktop();
    if (!d) return;
    // 用 ref 捕获最新 deskVersion，避免 effect 依赖数组里频繁重挂 onUpdateStatus
    let deskVersionRef: string | null = null;
    const unsubUpdate = d.onUpdateStatus?.((s) => {
      if (s.type === "checking") setUpdateMsg("正在检查更新…");
      else if (s.type === "up-to-date") setUpdateMsg(`已是最新版本 v${s.version ?? deskVersionRef ?? ""}`);
      else if (s.type === "available") setUpdateMsg(`发现新版本 v${s.version}，正在后台下载…`);
      else if (s.type === "progress") setUpdateMsg(`下载新版本 ${s.percent ?? 0}%`);
      else if (s.type === "downloaded") { setUpdateMsg(`v${s.version} 已就绪`); setUpdateReady(true); }
      else if (s.type === "error") setUpdateMsg("更新失败，可稍后重试或到 GitHub Releases 手动下载");
    });
    // 版本号就绪后更新 ref（onUpdateStatus 回调里用）
    d.getAppVersion?.().then((v) => { deskVersionRef = v; setDeskVersion(v); }).catch(() => {});
    // 本地偏好延后一拍再同步：effect 内同步 setState 会触发级联渲染（React Compiler 规则）
    const t = setTimeout(() => {
      try {
        setCloseActionState(localStorage.getItem("flowsound_close_action") === "exit" ? "exit" : "tray");
      } catch { /* ignore */ }
    }, 0);
    return () => { clearTimeout(t); unsubUpdate?.(); };
  }, []);

  const handleCheckUpdate = () => {
    setUpdateMsg("正在检查更新…");
    setUpdateReady(false);
    getDesktop()?.checkForUpdates?.();
  };

  const applyCloseAction = (a: "tray" | "exit") => {
    setCloseActionState(a);
    try { localStorage.setItem("flowsound_close_action", a); } catch { /* ignore */ }
    getDesktop()?.setCloseAction(a);
  };
  useEffect(() => {
    const t = setTimeout(() => {
      setMounted(true);
      try {
        setPerformanceOn(localStorage.getItem(PERFORMANCE_KEY) === "1");
      } catch { /* 浏览器禁止存储时沿用默认设置 */ }
    }, 0);
    return () => clearTimeout(t);
  }, []);

  const togglePerformance = () => {
    const next = !performanceOn;
    setPerformanceOn(next);
    document.documentElement.classList.toggle("performance", next);
    try {
      localStorage.setItem(PERFORMANCE_KEY, next ? "1" : "0");
    } catch {
      showToast("无法保存偏好，性能模式设置仅本次生效", "warning");
      return;
    }
    showToast(next ? "性能模式已开启" : "性能模式已关闭", "success");
  };

  const handleClearCache = async () => {
    clearApiCache();

    // 只移除明确属于播放器的缓存，避免误删新偏好或同源其他应用的数据。
    let partial = false;
    try {
      localStorage.removeItem(STORAGE_KEYS.dailyRecommend);
    } catch { partial = true; }

    let swCleared = false;
    try {
      if (typeof caches !== "undefined") {
        const names = (await caches.keys()).filter((name) => /^flowsound-v\d+$/.test(name));
        await Promise.all(names.map((name) => caches.delete(name)));
        swCleared = names.length > 0;
      }
    } catch { partial = true; }

    // 桌面版另有 Chromium HTTP 缓存和更新器遗留安装包。
    let diskCleared = false;
    const d = getDesktop();
    if (d?.clearDiskCache) {
      try {
        diskCleared = !!(await d.clearDiskCache())?.ok;
        if (!diskCleared) partial = true;
      } catch {
        partial = true;
      }
    }

    if (partial) {
      showToast("已清理可访问的缓存，部分缓存暂时无法清除", "warning");
      return;
    }
    showToast(
      diskCleared
        ? "缓存已清除（含桌面端磁盘缓存，封面图下次自动重建）"
        : swCleared
          ? "缓存已清除（含离线资源）"
          : "缓存已清除",
      "success"
    );
  };

  return (
    <div className="w-full space-y-5 max-w-2xl mx-auto">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <span className="gradient-text">设置</span>
        </h1>
        <p className="text-sm text-muted-foreground mt-1">自定义你的音乐体验</p>
      </div>

      <Section icon={Monitor} title="界面">
        <Row first title="主题模式" desc={mounted ? (theme === "dark" ? "当前：深色模式" : "当前：浅色模式") : "主题模式"}>
          <Button
            aria-pressed={mounted && theme === "light"}
            variant={mounted && theme === "light" ? "default" : "outline"}
            size="sm"
            onClick={() => setTheme("light")}
            className="cursor-pointer"
          >
            <Sun className="h-4 w-4 mr-1" />
            浅色
          </Button>
          <Button
            aria-pressed={mounted && theme === "dark"}
            variant={mounted && theme === "dark" ? "default" : "outline"}
            size="sm"
            onClick={() => setTheme("dark")}
            className="cursor-pointer"
          >
            <Moon className="h-4 w-4 mr-1" />
            深色
          </Button>
        </Row>
        <Row title="主题色" desc="主色、渐变和背景光斑将随主题色切换">
          <div className="flex flex-wrap gap-2">
            {THEME_PRESETS.map((p) => (
              <button
                key={p.id}
                aria-pressed={mounted && themePreset === p.id}
                onClick={() => setThemePreset(p.id)}
                className={cn(
                  "flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm cursor-pointer transition-all border",
                  mounted && themePreset === p.id
                    ? "bg-primary/10 text-primary font-medium border-primary/40"
                    : "text-muted-foreground border-border hover:text-foreground hover:border-foreground/30"
                )}
              >
                <span
                  className="w-3.5 h-3.5 rounded-full inline-block ring-1 ring-black/10"
                  style={{ background: p.dot }}
                />
                {p.label}
              </button>
            ))}
          </div>
        </Row>
        <Row title="性能模式" desc="关闭背景模糊与光斑动画，低配设备更流畅（玻璃质感会简化）">
          <Button
            aria-pressed={mounted && performanceOn}
            variant={mounted && performanceOn ? "default" : "outline"}
            size="sm"
            onClick={togglePerformance}
            className="cursor-pointer"
          >
            {mounted && performanceOn ? "已开启" : "已关闭"}
          </Button>
        </Row>

      </Section>

      <Section icon={Database} title="数据与缓存">
        <Row first title="导出数据" desc="将歌单、收藏、黑名单、播放记录和次数保存为 JSON 文件">
          <ExportLibraryButton />
        </Row>
        <Row title="导入数据" desc="先预览再合并，保留本机数据。备份文件仅在本机读取">
          <ImportLibraryButton />
        </Row>
        <Row title="清除缓存" desc="清理临时数据和离线资源，保留音乐库与偏好设置">
          <Button variant="outline" size="sm" onClick={handleClearCache} className="cursor-pointer">
            清除缓存
          </Button>
        </Row>
      </Section>

      {/* 桌面版（仅 Electron 壳内显示） */}
      {deskVersion !== null && (
        <Section icon={Laptop} title="桌面版">
          <Row first title="软件更新" desc={updateMsg || `当前版本 v${deskVersion} · 自动检查新版本，下载完成后提示重启`}>
            {updateReady ? (
              <Button variant="default" size="sm" onClick={() => getDesktop()?.restartForUpdate()} className="cursor-pointer">
                <RefreshCw className="h-4 w-4 mr-1.5" />
                重启并更新
              </Button>
            ) : (
              <Button variant="outline" size="sm" onClick={handleCheckUpdate} className="cursor-pointer">
                <RefreshCw className="h-4 w-4 mr-1.5" />
                检查更新
              </Button>
            )}
          </Row>
          <Row title="关闭按钮行为" desc="点窗口 X 时：缩到托盘继续播放，或直接退出应用">
            <div className="flex gap-2">
              <Button
                variant={closeAction === "tray" ? "default" : "outline"}
                size="sm"
                onClick={() => applyCloseAction("tray")}
                className="cursor-pointer"
              >
                缩到托盘
              </Button>
              <Button
                variant={closeAction === "exit" ? "default" : "outline"}
                size="sm"
                onClick={() => applyCloseAction("exit")}
                className="cursor-pointer"
              >
                直接退出
              </Button>
            </div>
          </Row>
        </Section>
      )}

      <p className="px-1 pt-2 text-xs text-muted-foreground/70">
        {APP_INFO.name} · v{APP_INFO.version} · {APP_INFO.tech}
      </p>
    </div>
  );
}
