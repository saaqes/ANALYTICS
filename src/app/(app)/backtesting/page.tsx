"use client";

import { useEffect, useRef, useState } from "react";
import { createChart, ColorType, LineSeries, type UTCTimestamp } from "lightweight-charts";
import { FlaskConical, Loader2 } from "lucide-react";
import { api, fmtMoney, fmtPct } from "@/lib/client/api";
import { useApp } from "@/lib/client/app";
import { STRATEGIES } from "@/lib/analysis/strategies";
import type { BacktestResult, Metrics } from "@/lib/analysis/backtest";
import { Badge, MarketSelect, Section, Stat } from "@/components/ui";

type Res = BacktestResult & { symbol: string; period: { from: number; to: number }; quotedPayouts: string[] };

function EquityChart({ data }: { data: { i: number; equity: number }[] }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const css = (n: string) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
    const chart = createChart(ref.current!, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: css("--muted") },
      grid: { vertLines: { visible: false }, horzLines: { color: css("--border") + "55" } },
      timeScale: { visible: false },
    });
    const s = chart.addSeries(LineSeries, { color: css("--accent"), lineWidth: 2 });
    // eje sintético: índice de la operación (no es una fecha)
    s.setData(data.map((d, k) => ({ time: (k + 1) as UTCTimestamp, value: d.equity })));
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [data]);
  return <div ref={ref} className="h-64 w-full" />;
}

function MetricsRow({ title, m, cur }: { title: string; m: Metrics; cur: string }) {
  return (
    <tr className="border-t border-line">
      <td className="py-2 font-semibold">{title}</td>
      <td>{m.trades}</td>
      <td>{fmtPct(m.hitRate)} <span className="text-[11px] text-muted">[{fmtPct(m.hitRateCI[0], 0)}–{fmtPct(m.hitRateCI[1], 0)}]</span></td>
      <td className={m.netProfit >= 0 ? "text-up" : "text-down"}>{fmtMoney(m.netProfit, cur)}</td>
      <td>{fmtMoney(m.maxDrawdown, cur)}</td>
      <td>{m.longestWinStreak} / {m.longestLossStreak}</td>
    </tr>
  );
}

export default function BacktestingPage() {
  const { symbol } = useApp();
  const [form, setForm] = useState({
    strategy: "parity_bias" as string,
    kind: "EVEN", digit: 5, ticks: 5000, initialCapital: 100, stake: 1, durationTicks: 1, endDate: "", useRealPayouts: true,
  });
  const [res, setRes] = useState<Res | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const cur = "USD";

  const run = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api<Res>("/api/backtest", {
        method: "POST",
        json: {
          symbol, strategy: form.strategy, ticks: form.ticks, initialCapital: form.initialCapital, stake: form.stake,
          durationTicks: form.durationTicks, useRealPayouts: form.useRealPayouts,
          ...(form.strategy === "fixed" ? { kind: form.kind, ...(["EVEN", "ODD"].includes(form.kind) ? {} : { digit: form.digit }) } : {}),
          ...(form.endDate ? { endEpoch: Math.floor(new Date(form.endDate + "T23:59:59Z").getTime() / 1000) } : {}),
        },
      });
      setRes(r);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const f = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((s) => ({ ...s, [k]: v }));

  return (
    <div className="grid gap-3 lg:grid-cols-[360px_1fr]">
      <Section title="Configuración">
        <div className="space-y-3">
          <div><label className="label">Mercado</label><MarketSelect /></div>
          <div>
            <label className="label">Estrategia</label>
            <select value={form.strategy} onChange={(e) => f("strategy", e.target.value)} className="input">
              {STRATEGIES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
          {form.strategy === "fixed" && (
            <div className="grid grid-cols-2 gap-2">
              <select value={form.kind} onChange={(e) => f("kind", e.target.value)} className="input">
                {["EVEN", "ODD", "OVER", "UNDER", "MATCHES", "DIFFERS"].map((k) => <option key={k}>{k}</option>)}
              </select>
              {!["EVEN", "ODD"].includes(form.kind) && <input type="number" min={0} max={9} value={form.digit} onChange={(e) => f("digit", Number(e.target.value))} className="input" />}
            </div>
          )}
          <div className="grid grid-cols-2 gap-2">
            <div><label className="label">Ticks</label><input type="number" min={500} max={20000} step={500} value={form.ticks} onChange={(e) => f("ticks", Number(e.target.value))} className="input" /></div>
            <div><label className="label">Duración (ticks)</label><input type="number" min={1} max={10} value={form.durationTicks} onChange={(e) => f("durationTicks", Number(e.target.value))} className="input" /></div>
            <div><label className="label">Capital virtual</label><input type="number" value={form.initialCapital} onChange={(e) => f("initialCapital", Number(e.target.value))} className="input" /></div>
            <div><label className="label">Importe</label><input type="number" step={0.01} value={form.stake} onChange={(e) => f("stake", Number(e.target.value))} className="input" /></div>
          </div>
          <div>
            <label className="label">Fin del periodo (opcional)</label>
            <input type="date" value={form.endDate} onChange={(e) => f("endDate", e.target.value)} className="input" />
            <p className="mt-1 text-[11px] text-muted">Prueba varios periodos para evitar elegir solo los favorables.</p>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.useRealPayouts} onChange={(e) => f("useRealPayouts", e.target.checked)} className="h-4 w-4" />
            Usar pagos reales cotizados por Deriv
          </label>
          {err && <p className="text-sm text-down">{err}</p>}
          <button onClick={run} disabled={busy} className="btn-primary w-full py-4">
            {busy ? <Loader2 className="animate-spin" /> : <FlaskConical size={18} />} Ejecutar simulación
          </button>
        </div>
      </Section>

      <div className="space-y-3">
        {!res && !busy && <div className="card p-8 text-center text-sm text-muted">Los resultados aparecerán aquí. Se usan ticks históricos oficiales de Deriv.</div>}
        {res && (
          <>
            <div className="card flex flex-wrap items-center gap-2 p-3 text-sm">
              <Badge tone="warn">SIMULACIÓN</Badge>
              <span className="text-muted">{res.symbol} · {res.ticks.toLocaleString("es")} ticks · {new Date(res.period.from * 1000).toLocaleString("es")} → {new Date(res.period.to * 1000).toLocaleString("es")}</span>
              <span className={`w-full text-xs ${res.usedEstimatedPayouts ? "text-warn" : "text-muted"}`}>{res.payoutNote}</span>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Stat label="Rentabilidad acumulada" value={fmtPct(res.metrics.returnPct)} tone={res.metrics.netProfit >= 0 ? "up" : "down"} sub={fmtMoney(res.metrics.netProfit, cur)} />
              <Stat label="Tasa de aciertos" value={fmtPct(res.metrics.hitRate)} sub={`${res.metrics.wins}/${res.metrics.trades}`} />
              <Stat label="Drawdown máximo" value={fmtMoney(res.metrics.maxDrawdown, cur)} tone="down" sub={fmtPct(res.metrics.maxDrawdownPct)} />
              <Stat label="Pérdida máxima" value={fmtMoney(res.metrics.maxLoss, cur)} tone="down" />
              <Stat label="Racha ganadora" value={res.metrics.longestWinStreak} tone="up" />
              <Stat label="Racha perdedora" value={res.metrics.longestLossStreak} tone="down" />
              <Stat label="Aleatoria (media)" value={fmtMoney(res.randomBaseline.meanProfit, cur)} sub={`P5 ${fmtMoney(res.randomBaseline.p5Profit, cur)} · P95 ${fmtMoney(res.randomBaseline.p95Profit, cur)}`} />
              <Stat label="Supera a la aleatoria" value={fmtPct(res.randomBaseline.beatenBy, 0)} sub={`de ${res.randomBaseline.runs} simulaciones`} />
            </div>
            <Section title="Evolución del capital virtual"><EquityChart data={res.equity} /></Section>
            <Section title="Validación">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[560px] text-sm">
                  <thead className="text-left text-[11px] uppercase text-muted"><tr><th className="py-2">Muestra</th><th>Op.</th><th>Aciertos (IC95)</th><th>Neto</th><th>Drawdown</th><th>Rachas G/P</th></tr></thead>
                  <tbody>
                    <MetricsRow title="Completa" m={res.metrics} cur={cur} />
                    <MetricsRow title="Dentro de muestra (70 %)" m={res.inSample} cur={cur} />
                    <MetricsRow title="Fuera de muestra (30 %)" m={res.outOfSample} cur={cur} />
                    {res.segments.map((s, i) => <MetricsRow key={i} title={`Periodo ${i + 1}/${res.segments.length}`} m={s} cur={cur} />)}
                  </tbody>
                </table>
              </div>
              <p className="mt-2 text-[11px] text-muted">Se muestran todos los periodos, también los desfavorables. Una estrategia sin resultados consistentes fuera de muestra no tiene ventaja demostrada.</p>
            </Section>
          </>
        )}
      </div>
    </div>
  );
}
