import { useEffect, useRef, useState } from "react";
import {
  Globe,
  KeyRound,
  HardDrive,
  Palette,
  Database,
  Download,
  Upload,
  Eye,
  EyeOff,
  Check,
  Loader2,
  Trash2,
} from "lucide-react";
import { usePlayerStore } from "@/lib/store";
import { useToastStore } from "@/lib/toast-store";
import { APP_INFO, MAX_HISTORY, PERFORMANCE_KEY } from "@/lib/constants";
import { clearMemoryCaches, getAppVersion, isTauri, testCustomSource } from "@/lib/backend";
import { applyMerge, BackupError, exportBackup, parseBackup, previewMerge, readLibrary } from "@/lib/library-backup";
import { scheduleDesktopLibrarySave } from "@/lib/desktop-library";
import type { AccentPreset } from "@/lib/types";

const ACCENTS: { id: AccentPreset; label: string; color: string }[] = [
  { id: "rose", label: "绯红", color: "#fa2d48" },
  { id: "blue", label: "钴蓝", color: "#3b82f6" },
  { id: "amber", label: "琥珀", color: "#f59e0b" },
  { id: "violet", label: "鸢尾", color: "#8b5cf6" },
];

export function SettingsView() {
  const sources = usePlayerStore((s) => s.sourcesConfig);
  const updateSourcesConfig = usePlayerStore((s) => s.updateSourcesConfig);
  const navigate = usePlayerStore((s) => s.navigate);
  const theme = usePlayerStore((s) => s.theme);
  const setTheme = usePlayerStore((s) => s.setTheme);
  const accent = usePlayerStore((s) => s.accent);
  const setAccent = usePlayerStore((s) => s.setAccent);
  const refreshLibrary = usePlayerStore((s) => s.refreshLibraryFromStorage);
  const showToast = useToastStore((s) => s.showToast);

  const [customUrl, setCustomUrl] = useState(sources.customSourceUrl);
  const [neteaseCookie, setNeteaseCookie] = useState(sources.neteaseCookie);
  const [qqCookie, setQqCookie] = useState(sources.qqCookie);
  const [showCookies, setShowCookies] = useState(false);
  const [testing, setTesting] = useState(false);
  const [version, setVersion] = useState<string>(APP_INFO.version);
  const [perfOn, setPerfOn] = useState(() => {
    try { return localStorage.getItem(PERFORMANCE_KEY) === "1"; } catch { return false; }
  });
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setCustomUrl(sources.customSourceUrl);
    setNeteaseCookie(sources.neteaseCookie);
    setQqCookie(sources.qqCookie);
  }, [sources]);

  useEffect(() => {
    void getAppVersion().then(setVersion).catch(() => {});
  }, []);

  const saveSourceSettings = async () => {
    await updateSourcesConfig({
      customSourceUrl: customUrl.trim(),
      neteaseCookie: neteaseCookie.trim(),
      qqCookie: qqCookie.trim(),
    });
    clearMemoryCaches();
    showToast("音源与账号配置已保存到本机", "success");
  };

  const handleTestCustom = async () => {
    const u = customUrl.trim();
    if (!u) {
      showToast("请先填写外部音源接口地址", "warning");
      return;
    }
    setTesting(true);
    try {
      await testCustomSource(u);
      showToast("连接测试成功，已返回有效音频地址", "success");
    } catch (e) {
      showToast(e instanceof Error ? e.message : "测试失败，请检查地址与返回格式", "error");
    } finally {
      setTesting(false);
    }
  };

  const togglePerf = () => {
    const next = !perfOn;
    setPerfOn(next);
    document.documentElement.classList.toggle("performance", next);
    try { localStorage.setItem(PERFORMANCE_KEY, next ? "1" : "0"); } catch { /* ignore */ }
    showToast(next ? "已开启低耗性能模式" : "已恢复沉浸动效", "info");
  };

  const handleExport = () => {
    try {
      const local = readLibrary(localStorage);
      const blob = new Blob([exportBackup(local.data)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `flowsound-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      showToast("已导出音乐库备份（不含 Cookie）", "success");
    } catch (e) {
      showToast(e instanceof BackupError ? e.message : "导出失败", "error");
    }
  };

  const handleImport = async (file: File) => {
    try {
      const backup = parseBackup(await file.text());
      const local = readLibrary(localStorage);
      const merged = previewMerge(local.data, backup, MAX_HISTORY);
      if (!merged.hasChanges) {
        showToast("备份中没有可新增的数据", "info");
        return;
      }
      applyMerge(localStorage, local, merged.data);
      refreshLibrary();
      scheduleDesktopLibrarySave();
      showToast("已增量合并到本机音乐库", "success");
    } catch (e) {
      showToast(e instanceof BackupError ? e.message : "导入失败，请检查 JSON 备份文件", "error");
    }
  };

  return (
    <div className="h-full overflow-y-auto px-6 py-5">
      <div className="max-w-2xl mx-auto space-y-6 pb-8">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">音源与设置</h1>
          <p className="text-xs text-[var(--text-secondary)] mt-1">
            配置外部音源、本机平台 Cookie、本地曲库与界面外观
          </p>
        </div>

        {/* 1. 自定义外部音源 */}
        <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)] flex items-center gap-2">
              <Globe className="size-3.5 text-[var(--accent)]" />自定义外部音源 / 解灰接口
            </h2>
            {sources.customSourceUrl && (
              <span className="text-[11px] text-emerald-400 flex items-center gap-1">
                <span className="size-1.5 rounded-full bg-emerald-400" />已启用
              </span>
            )}
          </div>
          <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
            已内置网易云 / QQ / 酷狗跨平台并发兜底 + B 站公开音频流自动补位。如需优先使用自建解灰源，可填入接口模板（支持变量
            <code className="mx-1 px-1 py-0.5 rounded bg-[var(--bg-elevated)] text-[11px]">{"{name}"}</code>
            <code className="mx-1 px-1 py-0.5 rounded bg-[var(--bg-elevated)] text-[11px]">{"{artist}"}</code>
            <code className="mx-1 px-1 py-0.5 rounded bg-[var(--bg-elevated)] text-[11px]">{"{id}"}</code>
            <code className="mx-1 px-1 py-0.5 rounded bg-[var(--bg-elevated)] text-[11px]">{"{platform}"}</code>
            <code className="mx-1 px-1 py-0.5 rounded bg-[var(--bg-elevated)] text-[11px]">{"{br}"}</code>
            ，返回纯 URL 或 JSON <code className="px-1 py-0.5 rounded bg-[var(--bg-elevated)] text-[11px]">{"{ url }"}</code>）。
          </p>
          <input
            type="url"
            value={customUrl}
            onChange={(e) => setCustomUrl(e.target.value)}
            placeholder="https://your-source.example/match?name={name}&artist={artist}&id={id}"
            className="w-full h-9 px-3 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] focus:border-[var(--border-strong)] text-xs outline-none"
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void saveSourceSettings()}
              className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-[var(--accent)] text-white text-xs font-semibold hover:opacity-90 cursor-pointer"
            >
              <Check className="size-3.5" />保存配置
            </button>
            <button
              type="button"
              disabled={testing || !customUrl.trim()}
              onClick={() => void handleTestCustom()}
              className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs hover:bg-[var(--bg-hover)] disabled:opacity-35 cursor-pointer"
            >
              {testing && <Loader2 className="size-3 animate-spin" />}测试连接
            </button>
          </div>
        </section>

        {/* 2. 本机平台账号 Cookie */}
        <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)] flex items-center gap-2">
              <KeyRound className="size-3.5 text-[var(--accent)]" />本机平台账号 Cookie（可选）
            </h2>
            <button
              type="button"
              onClick={() => setShowCookies((v) => !v)}
              className="inline-flex items-center gap-1 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              {showCookies ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
              {showCookies ? "隐藏" : "显示"}
            </button>
          </div>
          <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
            仅保存在本机应用目录，绝不上传第三方，也不会写入导出的 JSON 备份。填入自己已开通会员的网易云或 QQ 音乐 Cookie 后即可解锁对应完整曲库与高音质。
          </p>

          <div className="space-y-3">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-medium">网易云音乐 Cookie（如 MUSIC_U=...）</label>
                {sources.neteaseCookie && <span className="text-[11px] text-emerald-400">已配置</span>}
              </div>
              <input
                type={showCookies ? "text" : "password"}
                value={neteaseCookie}
                onChange={(e) => setNeteaseCookie(e.target.value)}
                placeholder="粘贴浏览器中的网易云 Cookie…"
                className="w-full h-9 px-3 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] focus:border-[var(--border-strong)] text-xs outline-none"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-medium">QQ 音乐 Cookie（含 uin / qm_keyst）</label>
                {sources.qqCookie && <span className="text-[11px] text-emerald-400">已配置</span>}
              </div>
              <input
                type={showCookies ? "text" : "password"}
                value={qqCookie}
                onChange={(e) => setQqCookie(e.target.value)}
                placeholder="粘贴浏览器中的 QQ 音乐 Cookie…"
                className="w-full h-9 px-3 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] focus:border-[var(--border-strong)] text-xs outline-none"
              />
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void saveSourceSettings()}
              className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-[var(--accent)] text-white text-xs font-semibold hover:opacity-90 cursor-pointer"
            >
              <Check className="size-3.5" />保存 Cookie
            </button>
            {(sources.neteaseCookie || sources.qqCookie) && (
              <button
                type="button"
                onClick={() => {
                  setNeteaseCookie("");
                  setQqCookie("");
                  void updateSourcesConfig({ neteaseCookie: "", qqCookie: "" }).then(() =>
                    showToast("已清除本机 Cookie", "info")
                  );
                }}
                className="inline-flex items-center gap-1 h-8 px-3 rounded-lg text-xs text-rose-400 hover:bg-rose-500/10 cursor-pointer"
              >
                <Trash2 className="size-3.5" />清除 Cookie
              </button>
            )}
          </div>
        </section>

        {/* 3. 本地音乐快捷入口 */}
        <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-medium flex items-center gap-2">
              <HardDrive className="size-4 text-[var(--accent)]" />本地音乐文件夹
            </h2>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              已添加 {sources.localFolders.length} 个扫描目录，支持 MP3 / FLAC / WAV / M4A
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate("local")}
            className="h-8 px-3.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs font-medium hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
          >
            管理本地曲库
          </button>
        </section>

        {/* 4. 外观与沉浸 */}
        <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)] flex items-center gap-2">
            <Palette className="size-3.5 text-[var(--accent)]" />外观与沉浸
          </h2>

          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium">色彩模式</p>
              <p className="text-xs text-[var(--text-secondary)]">推荐深色模式以获得最佳沉浸观感</p>
            </div>
            <div className="inline-flex p-0.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
              {(["dark", "light"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTheme(t)}
                  className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer ${
                    theme === t ? "bg-[var(--accent)] text-white" : "text-[var(--text-secondary)]"
                  }`}
                >
                  {t === "dark" ? "深色" : "浅色"}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between gap-4 pt-3 border-t border-[var(--border-subtle)]">
            <div>
              <p className="text-sm font-medium">强调色</p>
              <p className="text-xs text-[var(--text-secondary)]">克制的单色点缀</p>
            </div>
            <div className="flex items-center gap-2">
              {ACCENTS.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  title={a.label}
                  onClick={() => setAccent(a.id)}
                  className={`size-6 rounded-full cursor-pointer transition-transform ${
                    accent === a.id ? "scale-110 ring-2 ring-offset-2 ring-offset-[var(--bg-base)] ring-white/80" : "opacity-75 hover:opacity-100"
                  }`}
                  style={{ background: a.color }}
                />
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between gap-4 pt-3 border-t border-[var(--border-subtle)]">
            <div>
              <p className="text-sm font-medium">性能模式</p>
              <p className="text-xs text-[var(--text-secondary)]">关闭全屏背景流体呼吸动画，进一步降低 GPU 占用</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={perfOn}
              onClick={togglePerf}
              className={`h-6 w-10 rounded-full p-0.5 transition-colors cursor-pointer ${
                perfOn ? "bg-[var(--accent)]" : "bg-[var(--bg-active)]"
              }`}
            >
              <span className={`block size-5 rounded-full bg-white shadow transition-transform ${perfOn ? "translate-x-4" : ""}`} />
            </button>
          </div>
        </section>

        {/* 5. 备份与桌面壳 */}
        <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)] flex items-center gap-2">
            <Database className="size-3.5 text-[var(--accent)]" />数据与桌面版
          </h2>

          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium">音乐库 JSON 备份</p>
              <p className="text-xs text-[var(--text-secondary)]">包含收藏、歌单、历史与播放次数，增量合并导入</p>
            </div>
            <div className="flex items-center gap-2">
              <input
                ref={fileRef}
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleImport(f);
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                onClick={handleExport}
                className="inline-flex items-center gap-1 h-8 px-3 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <Download className="size-3.5" />导出
              </button>
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="inline-flex items-center gap-1 h-8 px-3 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <Upload className="size-3.5" />导入
              </button>
            </div>
          </div>

          {isTauri() && (
            <div className="flex items-center justify-between gap-4 pt-3 border-t border-[var(--border-subtle)]">
              <div>
                <p className="text-sm font-medium">点击关闭按钮时</p>
                <p className="text-xs text-[var(--text-secondary)]">最小化到系统托盘继续播放，或直接退出程序</p>
              </div>
              <div className="inline-flex p-0.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                {([
                  { id: "tray", label: "托盘常驻" },
                  { id: "exit", label: "直接退出" },
                ] as const).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => void updateSourcesConfig({ closeAction: opt.id })}
                    className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer ${
                      sources.closeAction === opt.id ? "bg-[var(--accent)] text-white" : "text-[var(--text-secondary)]"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex items-center justify-between pt-3 border-t border-[var(--border-subtle)] text-xs text-[var(--text-muted)]">
            <span>FlowSound 桌面版 · {APP_INFO.tech}</span>
            <span className="tabular-nums font-medium text-[var(--text-secondary)]">当前版本 v{version}</span>
          </div>
        </section>
      </div>
    </div>
  );
}
