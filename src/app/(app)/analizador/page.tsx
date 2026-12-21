"use client";

import { useEffect, useMemo, useState } from "react";
import { Brain, Loader2, RefreshCw } from "lucide-react";
import { api, fmtPct } from "@/lib/client/api";
import { useApp } from "@/lib/client/app";
import { useTicks } from "@/lib/client/realtime";
import { analyzeDigits, decimalsFromPip, WINDOWS } from "@/lib/analysis/digits";
import { STATUS_LABEL, type EngineReport, type SignalStatus } from "@/lib/analysis/neural";
import { DigitBars } from "@/components/DigitBars";
import { Badge, MarketSelect, Section, Stat } from "@/components/ui";

const STATUS_TONE: Record<SignalStatus, "muted" | "accent" | "warn" | "down" | "up"> = {
  ANALYZING: "muted", EVALUATING: "accent", NO_EDGE: "muted", HIGH_RISK: "down", VALIDATED: "up",
};

export default function AnalizadorPage() {
  const { symbol, markets } = useApp();
  const { ticks, pipSize } = useTicks(symbol);
  const [win, setWin] = useState<(typeof WINDOWS)[number]>(100);
  const [report, setReport] = useState<EngineReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  const a = useMemo(() => analyzeDigits(ticks, decimalsFromPip(pipSize)), [ticks, pipSize]);
  const w = a.windows.find((x) => x.size === win)!;

  const runEngine = async () => {
    setLoading(true);
    setErr(null);
    try {
      setReport(await api<EngineReport>(`/api/analysis/${symbol}`));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setReport(null);
    const t = setTimeout(runEngine, 1500);
    const iv = setInterval(runEngine, 60_000);
    return () => {
      clearTimeout(t);
      clearInterval(iv);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol]);

  const rows = useMemo(() => {
    if (!report) return [];
    const r = [...report.results].sort((x, y) => (y.expectedReturnLow ?? -9) - (x.expectedReturnLow ?? -9));
    return showAll ? r : r.slice(0, 8);
  }, [report, showAll]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-full max-w-sm"><MarketSelect /></div>
        <div className="flex rounded-xl bg-panel-2 p-0.5">
          {WINDOWS.map((n) => (
            <button key={n} onClick={() => setWin(n)} className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${win === n ? "bg-accent text-white" : "text-muted"}`}>
              {n === 1000 ? "1.000" : n}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-8">
        <Stat label="Último dígito" value={a.last ?? "—"} tone="accent" />
        <Stat label="Ticks recibidos" value={a.total} sub={`Calidad: ${a.sampleQuality}`} />
        <Stat label="Pares" value={fmtPct(w.even)} sub="teórico 50 %" />
        <Stat label="Impares" value={fmtPct(w.odd)} sub="teórico 50 %" />
        <Stat label="Over 4 / Under 5" value={`${fmtPct(w.over[4], 0)} / ${fmtPct(w.under[5], 0)}`} sub="teórico 50 % / 50 %" />
        <Stat label="χ² uniformidad" value={`p = ${w.chi2.pValue.toFixed(3)}`} tone={w.chi2.pValue < 0.01 ? "warn" : undefined} sub={`entropía ${w.entropyBits.toFixed(3)} bits`} />
        <Stat label="Racha actual" value={`${a.streak.length}× ${a.streak.digit ?? "—"}`} sub={`${a.streak.parityLength}× ${a.streak.parity === "even" ? "par" : "impar"}`} />
        <Stat label="Volatilidad" value={a.volatility.returnsStd != null ? `${(a.volatility.returnsStd * 1e4).toFixed(2)} pb` : "—"} sub={`σ retorno/tick (${a.volatility.window})`} />
      </div>

      <div className="grid gap-3 lg:grid-cols-[1.4fr_1fr]">
        <Section title={`Frecuencia de dígitos · últimos ${w.n}`} right={<span className="text-xs text-muted">{markets.find((m) => m.symbol === symbol)?.name}</span>}>
          <DigitBars w={w} last={a.last} />
        </Section>
        <Section title="Tiempo desde cada dígito (ticks)">
          <div className="grid grid-cols-5 gap-2">
            {a.gaps.map((g, d) => (
              <div key={d} className="rounded-xl bg-panel-2 p-2 text-center">
                <div className="text-lg font-bold">{d}</div>
                <div className="text-xs tabular-nums text-muted">{g ?? "—"}</div>
              </div>
            ))}
          </div>
          <p className="mt-3 text-[11px] text-muted">
            La ausencia de un dígito no aumenta ni reduce su probabilidad en un proceso independiente. Esto es una frecuencia observada, no una predicción.
          </p>
          <div className="mt-3 space-y-1 text-sm">
            <div className="flex justify-between"><span className="text-muted">Mayor racha par/impar</span><b>{a.longestParityRun}</b></div>
            <div className="flex justify-between"><span className="text-muted">Cambio estadístico (mitades)</span><b>{a.change ? `p = ${a.change.pValue.toFixed(3)}` : "—"}</b></div>
            <div className="flex justify-between"><span className="text-muted">Muestra para detectar ±2 pp</span><b>{a.sampleNeededFor2pp.toLocaleString("es")} ticks</b></div>
          </div>
        </Section>
      </div>

      <Section title="Over / Under observado">
        <div className="grid grid-cols-9 gap-1 text-center text-[11px]">
          {[...Array(9)].map((_, k) => (
            <div key={k} className="rounded-lg bg-panel-2 p-1.5">
              <div className="font-bold">&gt;{k}</div>
              <div className="tabular-nums">{fmtPct(w.over[k], 0)}</div>
              <div className="text-muted">teo {(9 - k) * 10}%</div>
            </div>
          ))}
        </div>
      </Section>

      {a.anomalies.length > 0 && (
        <Section title="Posibles anomalías">
          <ul className="space-y-1 text-sm">
            {a.anomalies.map((x, i) => <li key={i} className="text-warn">• {x.message}</li>)}
          </ul>
          <p className="mt-2 text-[11px] text-muted">Umbrales con corrección por comparaciones múltiples. Una anomalía no es por sí sola una ventaja operable.</p>
        </Section>
      )}

      <Section
        title="Neural Engine"
        right={<button onClick={runEngine} disabled={loading} className="btn-ghost px-3 py-1.5 text-xs">{loading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} Evaluar</button>}>
        {err && <p className="mb-2 text-sm text-down">{err}</p>}
        {report && (
          <div className={`mb-3 flex items-start gap-3 rounded-xl p-3 text-sm ${report.decision.trade ? "bg-up/10" : "bg-panel-2"}`}>
            <Brain className={report.decision.trade ? "text-up" : "text-muted"} />
            <div>
              <div className="font-semibold">{report.decision.trade ? "Oportunidad validada" : "Decisión: no operar"}</div>
              <div className="text-muted">{report.decision.reason} · muestra {report.sampleSize} ticks · horizonte {report.horizon} tick</div>
            </div>
          </div>
        )}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="text-left text-[11px] uppercase tracking-wide text-muted">
              <tr>
                <th className="py-2">Contrato</th><th>Teórica</th><th>Observada (IC95)</th><th>Estimada fuera de muestra</th>
                <th>Pago</th><th>Equilibrio</th><th>Rent. esperada</th><th>Riesgo</th><th>Estado</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.label} className="border-t border-line">
                  <td className="py-2 font-semibold">{r.label}</td>
                  <td>{fmtPct(r.theoretical)}</td>
                  <td>{fmtPct(r.observed)} <span className="text-[11px] text-muted">[{fmtPct(r.observedCI[0], 0)}–{fmtPct(r.observedCI[1], 0)}]</span></td>
                  <td>{r.estimate != null ? <>{fmtPct(r.estimate)} <span className="text-[11px] text-muted">[{fmtPct(r.estimateCI?.[0], 0)}–{fmtPct(r.estimateCI?.[1], 0)}] n={r.oosTrades}</span></> : "—"}</td>
                  <td>{r.payoutRatio ? `${r.payoutRatio.toFixed(3)}×` : "—"}</td>
                  <td>{fmtPct(r.breakEven)}</td>
                  <td className={(r.expectedReturn ?? 0) > 0 ? "text-up" : "text-down"}>{r.expectedReturn != null ? fmtPct(r.expectedReturn) : "—"}</td>
                  <td><Badge tone={r.risk === "alto" ? "down" : r.risk === "medio" ? "warn" : "up"}>{r.risk}</Badge></td>
                  <td><Badge tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {report && <button onClick={() => setShowAll(!showAll)} className="mt-2 text-xs text-accent">{showAll ? "Ver menos" : `Ver los ${report.results.length} contratos`}</button>}
        <p className="mt-3 text-[11px] text-muted">
          Teórica: suponiendo dígitos uniformes. Observada: frecuencia en la muestra. Estimada: acierto fuera de muestra de las entradas que el clasificador
          habría tomado (entrenado con el 70 % inicial, evaluado en el 30 % final), con IC ajustado por Bonferroni. Una señal solo se valida si el límite
          inferior supera la probabilidad de equilibrio calculada con el pago real de Deriv.
        </p>
      </Section>
    </div>
  );
}
