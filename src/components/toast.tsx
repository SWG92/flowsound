import { useToastStore } from "@/lib/toast-store";

const DOT_COLOR = {
  info: "bg-sky-400",
  success: "bg-emerald-400",
  warning: "bg-amber-400",
  error: "bg-rose-400",
} as const;

export function ToastViewport() {
  const toasts = useToastStore((s) => s.toasts);
  const remove = useToastStore((s) => s.removeToast);
  if (!toasts.length) return null;

  return (
    <div
      aria-live="polite"
      className="fixed bottom-[94px] right-5 z-[200] flex flex-col items-end gap-2 pointer-events-none px-2"
    >
      {toasts.map((t) => (
        <button
          key={t.id}
          type="button"
          onClick={() => remove(t.id)}
          className="pointer-events-auto flex items-center gap-2.5 px-4 py-2 rounded-full text-xs font-medium text-white/95 bg-[#161720]/92 border border-white/14 shadow-[0_10px_32px_rgba(0,0,0,0.48)] backdrop-blur-xl cursor-pointer transition-opacity hover:opacity-90"
        >
          <span className={`size-1.5 rounded-full shrink-0 ${DOT_COLOR[t.type]}`} />
          <span className="max-w-[340px] truncate">{t.message}</span>
        </button>
      ))}
    </div>
  );
}
