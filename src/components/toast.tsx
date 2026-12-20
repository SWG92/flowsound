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
      className="fixed top-[62px] left-1/2 -translate-x-1/2 z-[200] flex flex-col items-center gap-2 pointer-events-none px-4"
    >
      {toasts.map((t) => (
        <button
          key={t.id}
          type="button"
          onClick={() => remove(t.id)}
          className="pointer-events-auto flex items-center gap-2.5 px-4 py-2 rounded-full text-xs font-medium text-white/95 bg-[#16161d]/90 border border-white/12 shadow-[0_8px_30px_rgba(0,0,0,0.45)] backdrop-blur-xl cursor-pointer transition-opacity hover:opacity-90"
        >
          <span className={`size-1.5 rounded-full shrink-0 ${DOT_COLOR[t.type]}`} />
          <span className="max-w-[360px] truncate">{t.message}</span>
        </button>
      ))}
    </div>
  );
}
