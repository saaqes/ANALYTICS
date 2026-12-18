"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ShieldAlert } from "lucide-react";
import { api, fmtMoney, fmtPct } from "@/lib/client/api";
import { useApp } from "@/lib/client/app";
import { useRealtime } from "@/lib/client/realtime";
import { MarketChart, type ChartTrade } from "@/components/MarketChart";
import { TradePanel } from "@/components/TradePanel";
import { MarketSelect, Stat } from "@/components/ui";

interface Dash {
  connected: boolean;
  status?: string;
  account?: { id: string; type: "demo" | "real"; currency: string };
  balance?: number | null;
  session?: { profit: number; loss: number; net: number; returnPct: number | null; wins: number; losses: number; hitRate: number | null; halted: boolean; haltReason: string | null; activeContracts: number };
  remaining?: { losses: number; money: number };
  lastTrade?: { contract_type: string; symbol: string; status: string; profit: string | null } | null;
  open?: ChartTrade[];
}

export default function InicioPage() {
  const { me, symbol, markets } = useApp();
  const [d, setD] = useState<Dash | null>(null);
  const balance = useRealtime((s) => s.balance);
  const deriv = useRealtime((s) => s.deriv);
  const lastTradeEv = useRealtime((s) => s.lastTrade);
  const risk = useRealtime((s) => s.risk);

  useEffect(() => {
    api<Dash>("/api/dashboard").then(setD).catch(() => undefined);
  }, [lastTradeEv, risk, deriv]);

  const cur = d?.account?.currency ?? "USD";
  const s = d?.session;
  const marketName = markets.find((m) => m.symbol === symbol)?.name ?? symbol;
  const statusLabel: Record<string, string> = { open: "Conectado", reconnecting: "Reconectando", connecting: "Conectando", closed: "Desconectado" };

  return (
    <div className="space-y-3">
      {me && !me.deriv.connected && (
        <div className="card flex flex-wrap items-center gap-3 border-accent/50 p-4">
          <p className="flex-1 text-sm">Conecta tu cuenta de Deriv (demo o real) para ver tu saldo y operar.</p>
          <Link href="/ajustes" className="btn-primary">Conectar Deriv</Link>
        </div>
      )}
      {s?.halted && (
        <div className="card flex items-center gap-3 border-down/50 p-3 text-sm">
          <ShieldAlert className="shrink-0 text-down" />
          <span className="flex-1"><b>Risk Shield:</b> {s.haltReason}. Nuevas operaciones bloqueadas.</span>
          <Link href="/ajustes#riesgo" className="text-accent">Revisar</Link>
        </div>
      )}

      <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4 sm:gap-2 xl:grid-cols-6">
        <Stat label="Saldo" value={fmtMoney(balance ?? d?.balance ?? null, cur)} tone="accent" sub={d?.account ? `${d.account.type === "real" ? "Real" : "Demo"} · ${d.account.id}` : undefined} />
        <Stat label="Ganancia sesión" value={fmtMoney(s?.profit ?? 0, cur)} tone="up" />
        <Stat label="Pérdida sesión" value={fmtMoney(s?.loss ?? 0, cur)} tone="down" />
        <Stat label="Rentabilidad" value={fmtPct(s?.returnPct ?? null)} tone={(s?.net ?? 0) >= 0 ? "up" : "down"} sub={`Neto ${fmtMoney(s?.net ?? 0, cur)}`} />
        <Stat label="Ganadas / perdidas" value={<><span className="text-up">{s?.wins ?? 0}</span> / <span className="text-down">{s?.losses ?? 0}</span></>} />
        <Stat label="Tasa de aciertos" value={fmtPct(s?.hitRate ?? null)} />
        <Stat label="Contratos activos" value={s?.activeContracts ?? 0} />
        <Stat label="Mercado" value={<span className="text-sm">{marketName}</span>} />
        <Stat label="Conexión" value={<span className="text-sm">{me?.deriv.connected ? statusLabel[deriv] ?? deriv : "Sin cuenta"}</span>} tone={deriv === "open" ? "up" : "warn"} />
        <Stat label="Última operación" value={<span className="text-sm">{d?.lastTrade ? `${d.lastTrade.contract_type} · ${d.lastTrade.status}` : "—"}</span>}
          sub={d?.lastTrade?.profit != null ? fmtMoney(Number(d.lastTrade.profit), cur) : undefined} />
        <Stat label="Pérdidas restantes" value={d?.remaining ? `${d.remaining.losses} op.` : "—"} tone="warn" sub={d?.remaining ? `${fmtMoney(d.remaining.money, cur)} de margen` : undefined} />
        <Stat label="Estado" value={<span className="text-sm">{s?.halted ? "Bloqueado" : "Operativo"}</span>} tone={s?.halted ? "down" : "up"} />
      </div>

      <div className="grid gap-3 lg:grid-cols-[1fr_360px]">
        <div className="space-y-3">
          <div className="max-w-sm"><MarketSelect /></div>
          <MarketChart symbol={symbol} trades={d?.open ?? []} height={460} />
        </div>
        <TradePanel symbol={symbol} />
      </div>
    </div>
  );
}
