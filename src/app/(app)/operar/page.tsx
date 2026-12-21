"use client";

import { useEffect, useState } from "react";
import { api, fmtMoney } from "@/lib/client/api";
import { useApp } from "@/lib/client/app";
import { useRealtime, type ContractUpdate } from "@/lib/client/realtime";
import { MarketChart, type ChartTrade } from "@/components/MarketChart";
import { TradePanel } from "@/components/TradePanel";
import { Badge, MarketSelect, Section } from "@/components/ui";

export default function OperarPage() {
  const { symbol } = useApp();
  const [trades, setTrades] = useState<ChartTrade[]>([]);
  const lastTrade = useRealtime((s) => s.lastTrade);
  const contracts = useRealtime((s) => s.contracts);
  const currency = useRealtime((s) => s.currency);

  useEffect(() => {
    api<{ trades: (ChartTrade & { symbol: string })[] }>("/api/trades?limit=100")
      .then((r) => setTrades(r.trades.filter((t) => t.symbol === symbol)))
      .catch(() => undefined);
  }, [symbol, lastTrade]);

  const live = (Object.values(contracts) as ContractUpdate[]).sort((a, b) => (b.purchase_time ?? 0) - (a.purchase_time ?? 0)).slice(0, 8);

  return (
    <div className="grid gap-3 lg:grid-cols-[1fr_380px]">
      <div className="space-y-3">
        <div className="max-w-sm"><MarketSelect /></div>
        <MarketChart symbol={symbol} trades={trades} height={520} />
      </div>
      <div className="space-y-3">
        <TradePanel symbol={symbol} />
        <Section title="Contratos de esta sesión">
          {!live.length && <p className="text-sm text-muted">Sin contratos todavía.</p>}
          <div className="space-y-2">
            {live.map((c) => {
              const p = Number(c.profit ?? 0);
              return (
                <div key={c.contract_id} className="flex items-center gap-2 rounded-xl bg-panel-2 px-3 py-2 text-sm">
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-semibold">{c.contract_type} · {c.underlying_symbol}</div>
                    <div className="text-[11px] text-muted">#{c.contract_id}{c.tick_count ? ` · tick ${c.tick_passed ?? 0}/${c.tick_count}` : ""}</div>
                  </div>
                  <span className={`font-bold tabular-nums ${p >= 0 ? "text-up" : "text-down"}`}>{fmtMoney(p, currency)}</span>
                  <Badge tone={c.status === "won" ? "up" : c.status === "lost" ? "down" : "accent"}>{c.status === "open" ? "abierto" : c.status}</Badge>
                </div>
              );
            })}
          </div>
        </Section>
      </div>
    </div>
  );
}
