"use client";

import { useMemo, useState } from "react";
import { ChevronDown, Search } from "lucide-react";
import { useApp } from "@/lib/client/app";

export function Stat({ label, value, tone, sub }: { label: string; value: React.ReactNode; tone?: "up" | "down" | "accent" | "warn"; sub?: React.ReactNode }) {
  const color = tone === "up" ? "text-up" : tone === "down" ? "text-down" : tone === "accent" ? "text-accent" : tone === "warn" ? "text-warn" : "text-fg";
  return (
    <div className="card min-w-0 px-2.5 py-2 sm:px-3 sm:py-2.5">
      <div className="truncate text-[9px] font-medium uppercase tracking-wide text-muted sm:text-[10px]">{label}</div>
      <div className={`truncate text-sm font-bold tabular-nums sm:text-lg ${color}`}>{value}</div>
      {sub && <div className="hidden truncate text-[11px] text-muted sm:block">{sub}</div>}
    </div>
  );
}

export function Section({ title, right, children, className = "" }: { title: string; right?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`card p-4 ${className}`}>
      <div className="mb-3 flex items-center gap-2">
        <h2 className="text-sm font-bold uppercase tracking-wide text-muted">{title}</h2>
        <div className="ml-auto">{right}</div>
      </div>
      {children}
    </section>
  );
}

export function Badge({ children, tone = "muted" }: { children: React.ReactNode; tone?: "up" | "down" | "accent" | "warn" | "muted" }) {
  const cls = {
    up: "bg-up/15 text-up", down: "bg-down/15 text-down", accent: "bg-accent/15 text-accent", warn: "bg-warn/15 text-warn", muted: "bg-panel-2 text-muted",
  }[tone];
  return <span className={`inline-flex items-center rounded-lg px-2 py-0.5 text-[11px] font-semibold ${cls}`}>{children}</span>;
}

/** Selector de mercado con los símbolos que devuelve active_symbols para la cuenta. */
export function MarketSelect({ value, onChange }: { value?: string; onChange?: (s: string) => void }) {
  const { markets, symbol, setSymbol, marketsError } = useApp();
  const current = value ?? symbol;
  const set = onChange ?? setSymbol;
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const groups = useMemo(() => {
    const f = markets.filter((m) => !q || m.name.toLowerCase().includes(q.toLowerCase()) || m.symbol.toLowerCase().includes(q.toLowerCase()));
    const map = new Map<string, typeof f>();
    for (const m of f) {
      const k = m.subgroup && m.subgroup !== "none" ? m.subgroup : m.submarket;
      if (!map.has(k)) map.set(k, []);
      map.get(k)!.push(m);
    }
    return [...map.entries()].sort((a, b) => (a[0].includes("synthetic") || a[0].includes("random") ? -1 : a[0].localeCompare(b[0])));
  }, [markets, q]);
  const cur = markets.find((m) => m.symbol === current);
  return (
    <div className="relative">
      <button onClick={() => setOpen(!open)} className="input flex items-center justify-between gap-2 text-left font-semibold">
        <span className="truncate">{cur?.name ?? current}</span>
        <ChevronDown size={16} className="shrink-0 text-muted" />
      </button>
      {marketsError && <p className="mt-1 text-xs text-down">{marketsError}</p>}
      {open && (
        <div className="fade-in absolute z-30 mt-1 max-h-96 w-full min-w-72 overflow-auto rounded-2xl border border-line bg-panel p-2 shadow-2xl">
          <div className="relative mb-2">
            <Search size={14} className="absolute left-3 top-3 text-muted" />
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar mercado" className="input pl-8" />
          </div>
          {groups.map(([g, items]) => (
            <div key={g} className="mb-2">
              <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-muted">{g.replace(/_/g, " ")}</div>
              {items.map((m) => (
                <button key={m.symbol} onClick={() => { set(m.symbol); setOpen(false); setQ(""); }}
                  className={`flex w-full items-center justify-between rounded-lg px-2 py-2 text-left text-sm hover:bg-panel-2 ${m.symbol === current ? "text-accent" : ""}`}>
                  <span>{m.name}</span>
                  {!m.open && <span className="text-[10px] text-muted">cerrado</span>}
                </button>
              ))}
            </div>
          ))}
          {!markets.length && <div className="p-3 text-sm text-muted">Cargando mercados de Deriv…</div>}
        </div>
      )}
    </div>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-muted">{children}</div>;
}
