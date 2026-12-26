import { useEffect, useMemo } from "react";
import { X, RotateCcw, AudioWaveform } from "lucide-react";
import { useEQStore, type EQBand, type EQPresetName } from "@/lib/eq-store";

const PRESET_LABELS: { id: EQPresetName; label: string }[] = [
  { id: "normal", label: "原声" },
  { id: "pop", label: "流行" },
  { id: "rock", label: "摇滚" },
  { id: "classical", label: "古典" },
  { id: "jazz", label: "爵士" },
  { id: "dance", label: "电子" },
  { id: "vocal", label: "人声" },
];

const SVG_W = 500;
const SVG_H = 74;
const MID_Y = SVG_H / 2;

function buildResponsePaths(bands: EQBand[]) {
  const stepX = SVG_W / Math.max(1, bands.length - 1);
  const pts = bands.map((b, i) => ({
    x: i * stepX,
    y: MID_Y - (Math.max(-12, Math.min(12, b.gain)) / 12) * (MID_Y - 10),
  }));
  if (pts.length === 0) return { line: "", area: "", pts };
  let line = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const cx = ((p0.x + p1.x) / 2).toFixed(1);
    line += ` C ${cx} ${p0.y.toFixed(1)}, ${cx} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  }
  const last = pts[pts.length - 1];
  const area = `${line} L ${last.x.toFixed(1)} ${MID_Y} L ${pts[0].x.toFixed(1)} ${MID_Y} Z`;
  return { line, area, pts };
}

export function EQModal({ onClose }: { onClose: () => void }) {
  const enabled = useEQStore((s) => s.enabled);
  const loudnessNorm = useEQStore((s) => s.loudnessNorm);
  const preset = useEQStore((s) => s.preset);
  const bands = useEQStore((s) => s.bands);
  const toggleEQ = useEQStore((s) => s.toggleEQ);
  const toggleLoudnessNorm = useEQStore((s) => s.toggleLoudnessNorm);
  const setBand = useEQStore((s) => s.setBand);
  const setPreset = useEQStore((s) => s.setPreset);
  const resetBands = useEQStore((s) => s.resetBands);

  const curve = useMemo(() => buildResponsePaths(bands), [bands]);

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
        className="w-full max-w-xl rounded-2xl border border-[var(--border-strong)] bg-[var(--modal-bg)] backdrop-blur-2xl p-5 shadow-2xl space-y-4"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <h2 className="text-sm font-semibold">十段均衡器</h2>
            <button
              type="button"
              role="switch"
              aria-checked={enabled}
              aria-label="启用十段均衡器"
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
              aria-label="关闭均衡器"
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

        {/* 频响曲线可视化 */}
        <div
          aria-hidden="true"
          className={`rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 transition-opacity ${
            !enabled ? "opacity-45" : "opacity-100"
          }`}
        >
          <svg viewBox={`0 0 ${SVG_W} ${SVG_H}`} className="w-full h-[64px] overflow-visible">
            <line
              x1={0}
              y1={MID_Y}
              x2={SVG_W}
              y2={MID_Y}
              stroke="currentColor"
              className="text-[var(--border-strong)]"
              strokeDasharray="4 4"
              strokeWidth="1"
            />
            <path d={curve.area} fill="var(--accent-soft)" />
            <path
              d={curve.line}
              fill="none"
              stroke="var(--accent)"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {curve.pts.map((pt, i) => (
              <circle
                key={i}
                cx={pt.x}
                cy={pt.y}
                r="2.6"
                fill="var(--accent)"
                stroke="var(--bg-elevated)"
                strokeWidth="1.2"
              />
            ))}
          </svg>
        </div>

        <div className={`grid grid-cols-10 gap-2 pt-1 ${!enabled ? "opacity-45" : ""}`}>
          {bands.map((b, i) => (
            <div key={b.frequency} className="flex flex-col items-center gap-2">
              <span className="text-[10px] tabular-nums text-[var(--text-secondary)]">
                {b.gain > 0 ? `+${b.gain}` : b.gain}
              </span>
              <div className="h-30 flex items-center justify-center">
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
                  className="h-26 w-1.5 accent-[var(--accent)] cursor-pointer"
                />
              </div>
              <span className="text-[10px] text-[var(--text-muted)]">{b.label}</span>
            </div>
          ))}
        </div>

        {/* 智能响度均衡开关 */}
        <div className="flex items-center justify-between gap-3 pt-3 border-t border-[var(--border-subtle)]">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="size-8 rounded-lg bg-[var(--accent-soft)] text-[var(--accent)] grid place-items-center shrink-0">
              <AudioWaveform className="size-4" />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[var(--text-primary)]">智能响度均衡</p>
              <p className="text-[11px] text-[var(--text-muted)] truncate">
                跨平台自动平滑音量落差，避免切歌忽大忽小
              </p>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={loudnessNorm}
            aria-label="智能响度均衡"
            onClick={toggleLoudnessNorm}
            className={`h-6 w-10 rounded-full p-0.5 transition-colors cursor-pointer shrink-0 ${
              loudnessNorm ? "bg-[var(--accent)]" : "bg-[var(--bg-active)]"
            }`}
          >
            <span
              className={`block size-5 rounded-full bg-white shadow transition-transform ${
                loudnessNorm ? "translate-x-4" : "translate-x-0"
              }`}
            />
          </button>
        </div>
      </div>
    </div>
  );
}
