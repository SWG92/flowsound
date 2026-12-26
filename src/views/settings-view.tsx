import { useCallback, useEffect, useRef, useState } from "react";
import {
  AudioWaveform,
  Check,
  Database,
  Download,
  Eye,
  EyeOff,
  FolderOpen,
  Globe,
  HardDrive,
  Keyboard,
  KeyRound,
  Loader2,
  Palette,
  Trash2,
  Upload,
} from "lucide-react";
import { usePlayerStore } from "@/lib/store";
import { useToastStore } from "@/lib/toast-store";
import { APP_INFO, MAX_HISTORY, PERFORMANCE_KEY } from "@/lib/constants";
import {
  clearMemoryCaches,
  getAppVersion,
  getLibraryStorageInfo,
  isTauri,
  openDownloadsFolder,
  pickLocalFolder,
  testCustomSource,
} from "@/lib/backend";
import { applyMerge, BackupError, exportBackup, parseBackup, previewMerge, readLibrary } from "@/lib/library-backup";
import { scheduleDesktopLibrarySave } from "@/lib/desktop-library";
import { SourceHealthCard } from "@/components/source-health-card";
import type { AccentPreset, LibraryStorageInfo } from "@/lib/types";

const ACCENTS: { id: AccentPreset; label: string; color: string }[] = [
  { id: "rose", label: "绯红", color: "#fa2d48" },
  { id: "blue", label: "钴蓝", color: "#3b82f6" },
  { id: "amber", label: "琥珀", color: "#f59e0b" },
  { id: "violet", label: "鸢尾", color: "#8b5cf6" },
];

const CROSSFADE_PRESETS: { sec: number; label: string }[] = [
  { sec: 0, label: "关闭" },
  { sec: 2, label: "2s" },
  { sec: 3, label: "3s" },
  { sec: 5, label: "5s" },
  { sec: 8, label: "8s" },
];

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

interface SettingsViewProps {
  floatingLyricsOn?: boolean;
  onToggleFloatingLyrics?: () => void;
  onOpenShortcuts?: () => void;
}

export function SettingsView({
  floatingLyricsOn = false,
  onToggleFloatingLyrics,
  onOpenShortcuts,
}: SettingsViewProps) {
  const sources = usePlayerStore((s) => s.sourcesConfig);
  const updateSourcesConfig = usePlayerStore((s) => s.updateSourcesConfig);
  const navigate = usePlayerStore((s) => s.navigate);
  const theme = usePlayerStore((s) => s.theme);
  const setTheme = usePlayerStore((s) => s.setTheme);
  const accent = usePlayerStore((s) => s.accent);
  const setAccent = usePlayerStore((s) => s.setAccent);
  const crossfadeSec = usePlayerStore((s) => s.crossfadeSec);
  const setCrossfadeSec = usePlayerStore((s) => s.setCrossfadeSec);
  const softFade = usePlayerStore((s) => s.softFade);
  const setSoftFade = usePlayerStore((s) => s.setSoftFade);
  const favCount = usePlayerStore((s) => s.favoriteSongs.length);
  const playlistCount = usePlayerStore((s) => s.playlists.length);
  const refreshLibrary = usePlayerStore((s) => s.refreshLibraryFromStorage);
  const showToast = useToastStore((s) => s.showToast);

  const [customUrl, setCustomUrl] = useState(sources.customSourceUrl);
  const [neteaseCookie, setNeteaseCookie] = useState(sources.neteaseCookie);
  const [qqCookie, setQqCookie] = useState(sources.qqCookie);
  const [showCookies, setShowCookies] = useState(false);
  const [testing, setTesting] = useState(false);
  const [version, setVersion] = useState<string>(APP_INFO.version);
  const [storageInfo, setStorageInfo] = useState<LibraryStorageInfo | null>(null);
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

  const refreshStorageInfo = useCallback(() => {
    void getLibraryStorageInfo()
      .then(setStorageInfo)
      .catch(() => {});
  }, []);

  useEffect(() => {
    refreshStorageInfo();
  }, [refreshStorageInfo, favCount, playlistCount]);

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
      setTimeout(refreshStorageInfo, 300);
      showToast("已增量合并到本机音乐库", "success");
    } catch (e) {
      showToast(e instanceof BackupError ? e.message : "导入失败，请检查 JSON 备份文件", "error");
    }
  };

  const crossfadePct = Math.max(0, Math.min(100, (crossfadeSec / 8) * 100));

  return (
    <div className="h-full overflow-y-auto px-5 md:px-6 py-4">
      <div className="max-w-2xl mx-auto space-y-5 pb-8">
        <div className="rounded-2xl border border-[var(--border-subtle)] bg-gradient-to-r from-[var(--accent)]/10 via-[var(--bg-surface)] to-[var(--bg-surface)] px-5 py-4 flex items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold tracking-tight">音源与设置</h1>
            <p className="text-xs text-[var(--text-secondary)] mt-1">
              配置外部音源、本机平台 Cookie、播放听感与界面外观
            </p>
          </div>
          <span className="text-[11px] font-medium px-2.5 py-1 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-secondary)] tabular-nums shrink-0">
            v{version}
          </span>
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
            已内置网易云 / 咪咕 / 酷狗 / 酷我 / QQ / B 站跨平台并发兜底补位。如需优先使用自建解灰源，可填入接口模板（支持变量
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

        {/* 2.5 音源健康诊断（仅桌面端） */}
        <SourceHealthCard />

        {/* 3. 本地音乐与离线下载目录 */}
        <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-medium flex items-center gap-2">
                <HardDrive className="size-4 text-[var(--accent)]" />本地音乐与离线缓存
              </h2>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                已添加 {sources.localFolders.length} 个本地目录，支持 MP3 / FLAC / WAV / M4A 与断网离线收听
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate("local")}
              className="h-8 px-3.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs font-medium hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
            >
              管理本地与下载
            </button>
          </div>
          {isTauri() && (
            <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[var(--border-subtle)]">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium">离线下载目录</p>
                <p className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                  {sources.downloadDir || "默认保存于系统音乐目录 / FlowSound/Downloads"}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    void pickLocalFolder().then((dir) => {
                      if (!dir) return;
                      void updateSourcesConfig({ downloadDir: dir }).then(() =>
                        showToast("已更改离线下载保存目录", "success")
                      );
                    });
                  }}
                  className="h-7.5 px-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  更改目录
                </button>
                <button
                  type="button"
                  onClick={() => void openDownloadsFolder().catch(() => {})}
                  className="inline-flex items-center gap-1 h-7.5 px-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  <FolderOpen className="size-3.5" />打开目录
                </button>
              </div>
            </div>
          )}
        </section>

        {/* 3.5 播放与听感 */}
        <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)] flex items-center gap-2">
            <AudioWaveform className="size-3.5 text-[var(--accent)]" />播放与听感
          </h2>

          <div className="space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <p className="text-sm font-medium">曲间交叉淡入淡出（Crossfade）</p>
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] tabular-nums">
                    {crossfadeSec === 0 ? "已关闭" : `${crossfadeSec} 秒`}
                  </span>
                </div>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  曲末自动等功率平滑混音过渡到下一首
                </p>
              </div>

              <div className="inline-flex p-0.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                {CROSSFADE_PRESETS.map((opt) => (
                  <button
                    key={opt.sec}
                    type="button"
                    aria-pressed={crossfadeSec === opt.sec}
                    onClick={() => setCrossfadeSec(opt.sec)}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium tabular-nums cursor-pointer transition-colors ${
                      crossfadeSec === opt.sec
                        ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                        : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="fs-range-wrap flex items-center gap-3 pt-0.5">
              <span className="text-[11px] text-[var(--text-muted)] tabular-nums shrink-0">0s</span>
              <input
                type="range"
                aria-label="曲间交叉淡入淡出时长"
                min={0}
                max={8}
                step={1}
                value={crossfadeSec}
                onChange={(e) => setCrossfadeSec(Number(e.target.value))}
                style={{
                  background: `linear-gradient(to right, var(--accent) ${crossfadePct}%, var(--border-strong) ${crossfadePct}%)`,
                }}
                className="fs-range flex-1 h-1 rounded-full"
              />
              <span className="text-[11px] text-[var(--text-muted)] tabular-nums shrink-0">8s</span>
            </div>
          </div>

          <div className="flex items-center justify-between gap-4 pt-3 border-t border-[var(--border-subtle)]">
            <div>
              <p className="text-sm font-medium">暂停与恢复柔和渐变</p>
              <p className="text-xs text-[var(--text-secondary)]">
                暂停 180ms 渐隐、恢复 220ms 渐显，消除耳机爆音与突兀断音
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-label="暂停与恢复柔和渐变"
              aria-checked={softFade}
              onClick={() => setSoftFade(!softFade)}
              className={`h-6 w-10 rounded-full p-0.5 transition-colors cursor-pointer shrink-0 ${
                softFade ? "bg-[var(--accent)]" : "bg-[var(--bg-active)]"
              }`}
            >
              <span className={`block size-5 rounded-full bg-white shadow transition-transform ${softFade ? "translate-x-4" : ""}`} />
            </button>
          </div>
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

          {onToggleFloatingLyrics && (
            <div className="flex items-center justify-between gap-4 pt-3 border-t border-[var(--border-subtle)]">
              <div>
                <p className="text-sm font-medium">悬浮歌词窗</p>
                <p className="text-xs text-[var(--text-secondary)]">
                  {isTauri()
                    ? "独立置顶透明桌面歌词，支持悬停拖动、自选颜色/字号与一键锁定解锁"
                    : "在窗口内显示可拖动悬浮歌词条，支持自选颜色、字号与位置锁定"}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="悬浮歌词窗"
                aria-checked={floatingLyricsOn}
                onClick={onToggleFloatingLyrics}
                className={`h-6 w-10 rounded-full p-0.5 transition-colors cursor-pointer shrink-0 ${
                  floatingLyricsOn ? "bg-[var(--accent)]" : "bg-[var(--bg-active)]"
                }`}
              >
                <span className={`block size-5 rounded-full bg-white shadow transition-transform ${floatingLyricsOn ? "translate-x-4" : ""}`} />
              </button>
            </div>
          )}

          <div className="flex items-center justify-between gap-4 pt-3 border-t border-[var(--border-subtle)]">
            <div>
              <p className="text-sm font-medium">性能模式</p>
              <p className="text-xs text-[var(--text-secondary)]">关闭全屏背景流体呼吸动画，进一步降低 GPU 占用</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-label="性能模式"
              aria-checked={perfOn}
              onClick={togglePerf}
              className={`h-6 w-10 rounded-full p-0.5 transition-colors cursor-pointer shrink-0 ${
                perfOn ? "bg-[var(--accent)]" : "bg-[var(--bg-active)]"
              }`}
            >
              <span className={`block size-5 rounded-full bg-white shadow transition-transform ${perfOn ? "translate-x-4" : ""}`} />
            </button>
          </div>

          {onOpenShortcuts && (
            <div className="flex items-center justify-between gap-4 pt-3 border-t border-[var(--border-subtle)]">
              <div>
                <p className="text-sm font-medium">键盘快捷键</p>
                <p className="text-xs text-[var(--text-secondary)]">支持全局媒体键、空格播控、F 全屏歌词、V 黑胶、Z 纯净模式</p>
              </div>
              <button
                type="button"
                onClick={onOpenShortcuts}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
              >
                <Keyboard className="size-3.5" />查看快捷键
              </button>
            </div>
          )}
        </section>

        {/* 5. 备份与桌面壳 */}
        <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)] flex items-center gap-2">
              <Database className="size-3.5 text-[var(--accent)]" />数据与桌面版
            </h2>
            {storageInfo && (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] tabular-nums">
                <span className="size-1.5 rounded-full bg-[var(--accent)]" />
                {storageInfo.engine === "sqlite" ? "SQLite (WAL)" : "LocalStorage"}
                <span className="opacity-75">· rev #{storageInfo.revision}</span>
              </span>
            )}
          </div>

          {storageInfo && (
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 px-3.5 py-2.5 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-[var(--text-primary)]">
                  {storageInfo.engine === "sqlite" ? "SQLite (WAL) 本机统一存储引擎" : "浏览器 LocalStorage 存储引擎"}
                </span>
                <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                  {formatBytes(storageInfo.dbSizeBytes)}
                </span>
              </div>
              <p className="text-[11.5px] text-[var(--text-secondary)] tabular-nums">
                收藏 {storageInfo.favoritesCount} 首 · 歌单 {storageInfo.playlistsCount} 个（共 {storageInfo.playlistTracksCount} 首） · 历史 {storageInfo.historyCount} 首
              </p>
              {storageInfo.dbPath && (
                <p className="text-[11px] text-[var(--text-muted)] truncate" title={storageInfo.dbPath}>
                  {storageInfo.dbPath}
                </p>
              )}
            </div>
          )}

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
