"use client";

import type { WindowStats } from "@/lib/analysis/digits";

/** Barras de frecuencia por dígito: observada (barra), IC95 (bigote) y teórica (línea al 10 %). */
export function DigitBars({ w, last, compact = false }: { w: WindowStats; last: number | null; compact?: boolean }) {
  const max = Math.max(0.2, ...w.ci.map((c) => c[1]));
  const h = compact ? 110 : 180;
  return (
    <div>
      <div className="relative flex items-end gap-1.5 sm:gap-2" style={{ height: h }}>
        <div className="pointer-events-none absolute inset-x-0 border-t border-dashed border-muted/60" style={{ bottom: (0.1 / max) * h }}>
          <span className="absolute -top-4 right-0 text-[10px] text-muted">teórico 10 %</span>
        </div>
        {w.freqs.map((f, d) => {
          const isMost = w.n > 0 && w.most.includes(d);
          const isLeast = w.n > 0 && w.least.includes(d);
          const [lo, hi] = w.ci[d]!;
          return (
            <div key={d} className="relative flex h-full flex-1 flex-col items-center justify-end">
              {w.n > 0 && <div className="absolute w-px bg-fg/40" style={{ bottom: (lo / max) * h, height: Math.max(1, ((hi - lo) / max) * h) }} />}
              <div className="mb-0.5 text-[10px] tabular-nums text-muted">{(f * 100).toFixed(1)}</div>
              <div
                className={`w-full rounded-t-md transition-all duration-300 ${isMost ? "bg-up" : isLeast ? "bg-down" : "bg-accent"}`}
                style={{ height: `${(f / max) * 100}%`, minHeight: 2 }}
              />
            </div>
          );
        })}
      </div>
      <div className="mt-1.5 flex gap-1.5 sm:gap-2">
        {w.freqs.map((_, d) => (
          <div key={d} className={`flex-1 rounded-md py-1 text-center text-sm font-bold ${d === last ? "bg-accent text-white" : "bg-panel-2"}`}>{d}</div>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-3 text-[11px] text-muted">
        <span><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-up" />más frecuente</span>
        <span><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-down" />menos frecuente</span>
        <span>│ IC 95 % · n = {w.n}</span>
      </div>
    </div>
  );
}
