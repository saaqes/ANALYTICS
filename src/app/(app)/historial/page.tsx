"use client";

import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { api, fmtMoney, fmtPct } from "@/lib/client/api";
import { useRealtime } from "@/lib/client/realtime";
import { Badge, Empty, Section, Stat } from "@/components/ui";

interface Trade {
  id: string;
  contract_id: string | null;
  buy_transaction_id: string | null;
  account_type: "demo" | "real";
  symbol: string;
  contract_type: string;
  stake: string;
  currency: string;
  barrier: string | null;
  entry_spot: string | null;
  exit_spot: string | null;
  created_at: string;
  status: string;
  profit: string | null;
  method: string;
  error_message: string | null;
}

interface Res {
  trades: Trade[];
  stats: { settled: number; wins: number; losses: number; hitRate: number | null; net: number; staked: number; roi: number | null; byDay: { day: string; trades: number; wins: number; net: number }[] };
}

const STATUS: Record<string, [string, "up" | "down" | "accent" | "warn" | "muted"]> = {
  won: ["Ganada", "up"], lost: ["Perdida", "down"], open: ["Abierta", "accent"], pending: ["Sin confirmar", "warn"],
  sold: ["Vendida", "muted"], cancelled: ["Cancelada", "muted"], failed: ["Rechazada", "muted"],
};

export default function HistorialPage() {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [type, setType] = useState("");
  const [res, setRes] = useState<Res | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const lastTrade = useRealtime((s) => s.lastTrade);

  const qs = new URLSearchParams({ ...(from && { from }), ...(to && { to }), ...(type && { accountType: type }) }).toString();
  useEffect(() => {
    api<Res>(`/api/trades?${qs}`).then(setRes).catch((e) => setErr(e.message));
  }, [qs, lastTrade]);

  const cur = res?.trades[0]?.currency ?? "USD";
  return (
    <div className="space-y-3">
      <div className="card flex flex-wrap items-end gap-2 p-3">
        <div><label className="label">Desde</label><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="input" /></div>
        <div><label className="label">Hasta</label><input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="input" /></div>
        <div>
          <label className="label">Cuenta</label>
          <select value={type} onChange={(e) => setType(e.target.value)} className="input"><option value="">Todas</option><option value="demo">Demo</option><option value="real">Real</option></select>
        </div>
        <a href={`/api/trades/export?${qs}`} className="btn-ghost ml-auto"><Download size={16} /> Exportar CSV</a>
      </div>
      {err && <p className="text-sm text-down">{err}</p>}
      {res && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          <Stat label="Liquidadas" value={res.stats.settled} />
          <Stat label="Ganadas / perdidas" value={<><span className="text-up">{res.stats.wins}</span> / <span className="text-down">{res.stats.losses}</span></>} />
          <Stat label="Tasa de aciertos" value={fmtPct(res.stats.hitRate)} />
          <Stat label="Resultado neto" value={fmtMoney(res.stats.net, cur)} tone={res.stats.net >= 0 ? "up" : "down"} />
          <Stat label="Rentabilidad" value={fmtPct(res.stats.roi)} sub={`sobre ${fmtMoney(res.stats.staked, cur)}`} />
        </div>
      )}
      {res && res.stats.byDay.length > 0 && (
        <Section title="Por fecha">
          <div className="flex gap-2 overflow-x-auto">
            {res.stats.byDay.map((d) => (
              <div key={d.day} className="min-w-28 rounded-xl bg-panel-2 p-2 text-xs">
                <div className="text-muted">{d.day}</div>
                <div className={`font-bold ${d.net >= 0 ? "text-up" : "text-down"}`}>{fmtMoney(d.net, cur)}</div>
                <div className="text-muted">{d.wins}/{d.trades} ganadas</div>
              </div>
            ))}
          </div>
        </Section>
      )}
      <Section title="Operaciones (resultados oficiales de Deriv)">
        {res && !res.trades.length ? <Empty>Sin operaciones en este periodo.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] text-sm">
              <thead className="text-left text-[11px] uppercase tracking-wide text-muted">
                <tr><th className="py-2">Fecha</th><th>Contrato</th><th>Transacción</th><th>Cuenta</th><th>Mercado</th><th>Tipo</th><th>Importe</th><th>Entrada</th><th>Salida</th><th>Estado</th><th>Resultado</th><th>Método</th></tr>
              </thead>
              <tbody>
                {res?.trades.map((t) => {
                  const [label, tone] = STATUS[t.status] ?? [t.status, "muted"];
                  return (
                    <tr key={t.id} className="border-t border-line" title={t.error_message ?? undefined}>
                      <td className="whitespace-nowrap py-2 text-muted">{new Date(t.created_at).toLocaleString("es")}</td>
                      <td className="tabular-nums">{t.contract_id ?? "—"}</td>
                      <td className="tabular-nums text-muted">{t.buy_transaction_id ?? "—"}</td>
                      <td><Badge tone={t.account_type === "real" ? "warn" : "accent"}>{t.account_type}</Badge></td>
                      <td>{t.symbol}</td>
                      <td>{t.contract_type}{t.barrier ? ` ${t.barrier}` : ""}</td>
                      <td className="tabular-nums">{fmtMoney(Number(t.stake), t.currency)}</td>
                      <td className="tabular-nums">{t.entry_spot ?? "—"}</td>
                      <td className="tabular-nums">{t.exit_spot ?? "—"}</td>
                      <td><Badge tone={tone}>{label}</Badge></td>
                      <td className={`font-semibold tabular-nums ${Number(t.profit) > 0 ? "text-up" : Number(t.profit) < 0 ? "text-down" : ""}`}>{t.profit != null ? fmtMoney(Number(t.profit), t.currency) : "—"}</td>
                      <td className="capitalize text-muted">{t.method === "voice" ? "voz" : t.method === "auto" ? "automático" : "manual"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </div>
  );
}
