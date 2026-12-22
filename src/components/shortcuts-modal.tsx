import { useEffect } from "react";
import { X, Keyboard } from "lucide-react";

const GROUPS: { title: string; items: { keys: string[]; label: string }[] }[] = [
  {
    title: "播放控制",
    items: [
      { keys: ["Space"], label: "播放 / 暂停" },
      { keys: ["←", "→"], label: "快退 / 快进 5 秒" },
      { keys: ["Ctrl", "← / →"], label: "上一首 / 下一首" },
      { keys: ["Ctrl", "↑ / ↓"], label: "增大 / 减小音量" },
      { keys: ["M"], label: "静音 / 恢复音量" },
    ],
  },
  {
    title: "沉浸与视图",
    items: [
      { keys: ["Ctrl", "K"], label: "聚焦全局搜索" },
      { keys: ["F", "L"], label: "展开 / 收起全屏沉浸歌词" },
      { keys: ["Z"], label: "切换纯净禅意歌词模式（全屏内）" },
      { keys: ["V"], label: "切换黑胶唱片 / 经典封面（全屏内）" },
      { keys: ["[", "]"], label: "歌词时间延后 / 提前 0.2s（全屏内）" },
      { keys: ["\\"], label: "重置当前歌曲歌词时间偏移（全屏内）" },
      { keys: ["Ctrl", "A"], label: "歌曲列表多选模式下全选" },
      { keys: ["Q"], label: "打开 / 关闭播放队列抽屉" },
      { keys: ["?"], label: "查看快捷键说明" },
    ],
  },
];

export function ShortcutsModal({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[135] bg-black/60 backdrop-blur-sm grid place-items-center p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="快捷键速查"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-2xl border border-[var(--border-strong)] bg-[var(--modal-bg)] backdrop-blur-2xl p-5 shadow-2xl space-y-5"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <Keyboard className="size-4 text-[var(--accent)]" />键盘快捷键
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="size-7 rounded-md grid place-items-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="space-y-4">
          {GROUPS.map((g) => (
            <div key={g.title} className="space-y-2">
              <p className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                {g.title}
              </p>
              <div className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3">
                {g.items.map((item) => (
                  <div key={item.label} className="py-2 flex items-center justify-between gap-4 text-xs">
                    <span className="text-[var(--text-secondary)]">{item.label}</span>
                    <span className="flex items-center gap-1 shrink-0">
                      {item.keys.map((k) => (
                        <kbd
                          key={k}
                          className="px-1.5 py-0.5 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[11px] font-mono text-[var(--text-primary)]"
                        >
                          {k}
                        </kbd>
                      ))}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
