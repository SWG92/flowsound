import { useEffect } from "react";
import { X, RotateCcw } from "lucide-react";
import { useEQStore, type EQPresetName } from "@/lib/eq-store";

const PRESET_LABELS: { id: EQPresetName; label: string }[] = [
  { id: "normal", label: "原声" },
  { id: "pop", label: "流行" },
  { id: "rock", label: "摇滚" },
  { id: "classical", label: "古典" },
  { id: "jazz", label: "爵士" },
  { id: "dance", label: "电子" },
  { id: "vocal", label: "人声" },
];

export function EQModal({ onClose }: { onClose: () => void }) {
  const enabled = useEQStore((s) => s.enabled);
  const preset = useEQStore((s) => s.preset);
  const bands = useEQStore((s) => s.bands);
  const toggleEQ = useEQStore((s) => s.toggleEQ);
  const setBand = useEQStore((s) => s.setBand);
  const setPreset = useEQStore((s) => s.setPreset);
  const resetBands = useEQStore((s) => s.resetBands);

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
      className="fixed inset-0 z-[130] bg-black/60 backdrop-blur-sm grid place-items-center p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="均衡器"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl rounded-2xl border border-[var(--border-strong)] bg-[var(--modal-bg)] backdrop-blur-2xl p-5 shadow-2xl space-y-5"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <h2 className="text-sm font-semibold">十段均衡器</h2>
            <button
              type="button"
              role="switch"
              aria-checked={enabled}
              onClick={toggleEQ}
              className={`h-6 w-10 rounded-full p-0.5 transition-colors cursor-pointer ${
                enabled ? "bg-[var(--accent)]" : "bg-[var(--bg-active)]"
              }`}
            >
              <span
                className={`block size-5 rounded-full bg-white shadow transition-transform ${
                  enabled ? "translate-x-4" : "translate-x-0"
                }`}
              />
            </button>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={resetBands}
              title="重置原声"
              className="size-7 rounded-md grid place-items-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              <RotateCcw className="size-3.5" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="size-7 rounded-md grid place-items-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {PRESET_LABELS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                if (!enabled) toggleEQ();
                setPreset(p.id);
              }}
              className={`px-3 py-1 rounded-full text-xs cursor-pointer transition-colors ${
                preset === p.id && enabled
                  ? "bg-[var(--accent)] text-white font-medium"
                  : "bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className={`grid grid-cols-10 gap-2 pt-2 ${!enabled ? "opacity-45" : ""}`}>
          {bands.map((b, i) => (
            <div key={b.frequency} className="flex flex-col items-center gap-2">
              <span className="text-[10px] tabular-nums text-[var(--text-secondary)]">
                {b.gain > 0 ? `+${b.gain}` : b.gain}
              </span>
              <div className="h-32 flex items-center justify-center">
                <input
                  type="range"
                  aria-label={`${b.label} Hz`}
                  min={-12}
                  max={12}
                  step={1}
                  value={b.gain}
                  disabled={!enabled}
                  onChange={(e) => setBand(i, Number(e.target.value))}
                  style={{ writingMode: "vertical-lr", direction: "rtl" }}
                  className="h-28 w-1.5 accent-[var(--accent)] cursor-pointer"
                />
              </div>
              <span className="text-[10px] text-[var(--text-muted)]">{b.label}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
