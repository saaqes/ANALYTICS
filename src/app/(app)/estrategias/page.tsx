"use client";

import { useEffect, useState } from "react";
import { Pause, Play, Square } from "lucide-react";
import { api, fmtMoney } from "@/lib/client/api";
import { useApp } from "@/lib/client/app";
import { useRealtime } from "@/lib/client/realtime";
import { STRATEGIES } from "@/lib/analysis/strategies";
import type { AutoConfig } from "@/lib/shared/auto";
import { Badge, MarketSelect, Section } from "@/components/ui";

interface Run {
  runId: string;
  status: "running" | "paused" | "stopped";
  config: AutoConfig;
  startedAt: number;
  lastDecision: string;
  tradesPlaced: number;
}

interface RecentRun {
  id: string;
  status: string;
  started_at: string;
  ended_at: string | null;
  stop_reason: string | null;
  trades: string;
  net: string;
  config: AutoConfig;
}

const DEFAULT: Omit<AutoConfig, "symbol"> = {
  strategy: "neural", stake: 1, durationTicks: 1, maxTrades: 10, maxLoss: 5, profitTarget: null, maxRuntimeMin: 60,
  maxRisk: 3, maxConcurrent: 1, batchSize: 1, batchIntervalMs: 2000, minSample: 1000,
};

function Num({ label, value, onChange, step = 1, min = 0 }: { label: string; value: number | null; onChange: (v: number) => void; step?: number; min?: number }) {
  return (
    <div>
      <label className="label">{label}</label>
      <input type="number" step={step} min={min} value={value ?? ""} onChange={(e) => onChange(Number(e.target.value))} className="input" />
    </div>
  );
}

export default function EstrategiasPage() {
  const { symbol } = useApp();
  const live = useRealtime((s) => s.auto) as Run | null;
  const currency = useRealtime((s) => s.currency);
  const [run, setRun] = useState<Run | null>(null);
  const [recent, setRecent] = useState<RecentRun[]>([]);
  const [cfg, setCfg] = useState<Omit<AutoConfig, "symbol">>(DEFAULT);
  const [batchMode, setBatchMode] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = () => api<{ run: Run | null; recent: RecentRun[] }>("/api/auto").then((r) => { setRun(r.run); setRecent(r.recent); }).catch(() => undefined);
  useEffect(() => { void load(); }, []);
  useEffect(() => { if (live) setRun(live); }, [live]);

  const act = async (action: "start" | "pause" | "resume" | "stop") => {
    setErr(null);
    setBusy(true);
    try {
      const body = action === "start"
        ? { action, config: { ...cfg, symbol, batchSize: batchMode ? cfg.batchSize : 1, maxConcurrent: batchMode ? cfg.maxConcurrent : 1 } }
        : { action };
      const r = await api<{ run: Run }>("/api/auto", { method: "POST", json: body });
      setRun(r.run);
      void load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const set = <K extends keyof typeof cfg>(k: K, v: (typeof cfg)[K]) => setCfg((c) => ({ ...c, [k]: v }));
  const active = run && run.status !== "stopped";
  const strategyInfo = STRATEGIES.find((s) => s.id === cfg.strategy);

  return (
    <div className="grid gap-3 lg:grid-cols-[1fr_380px]">
      <div className="space-y-3">
        <Section title="Modo automático">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">Mercado</label>
              <MarketSelect />
            </div>
            <div>
              <label className="label">Estrategia</label>
              <select value={cfg.strategy} onChange={(e) => set("strategy", e.target.value as AutoConfig["strategy"])} className="input">
                {STRATEGIES.filter((s) => s.id !== "random").map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              <p className="mt-1 text-[11px] text-muted">{strategyInfo?.description}</p>
            </div>
            {cfg.strategy === "fixed" && (
              <>
                <div>
                  <label className="label">Contrato</label>
                  <select value={cfg.kind ?? ""} onChange={(e) => set("kind", e.target.value as AutoConfig["kind"])} className="input">
                    <option value="">Elegir…</option>
                    {["EVEN", "ODD", "OVER", "UNDER", "MATCHES", "DIFFERS"].map((k) => <option key={k} value={k}>{k}</option>)}
                  </select>
                </div>
                {cfg.kind && !["EVEN", "ODD"].includes(cfg.kind) && <Num label="Dígito" value={cfg.digit ?? 0} onChange={(v) => set("digit", v)} />}
              </>
            )}
            <Num label={`Importe por operación (${currency})`} value={cfg.stake} step={0.01} onChange={(v) => set("stake", v)} />
            <Num label="Duración (ticks)" value={cfg.durationTicks} onChange={(v) => set("durationTicks", v)} min={1} />
            <Num label="Cantidad máxima de operaciones" value={cfg.maxTrades} onChange={(v) => set("maxTrades", v)} min={1} />
            <Num label="Límite de pérdidas" value={cfg.maxLoss} step={0.01} onChange={(v) => set("maxLoss", v)} />
            <Num label="Objetivo de ganancias (opcional)" value={cfg.profitTarget} step={0.01} onChange={(v) => set("profitTarget", v > 0 ? v : null)} />
            <Num label="Tiempo máximo (min)" value={cfg.maxRuntimeMin} onChange={(v) => set("maxRuntimeMin", v)} min={1} />
            <Num label="Riesgo máximo acumulado" value={cfg.maxRisk} step={0.01} onChange={(v) => set("maxRisk", v)} />
            <Num label="Muestra mínima (ticks)" value={cfg.minSample} onChange={(v) => set("minSample", v)} min={300} />
          </div>

          <label className="mt-4 flex items-center gap-2 text-sm">
            <input type="checkbox" checked={batchMode} onChange={(e) => setBatchMode(e.target.checked)} className="h-4 w-4 accent-[var(--accent)]" />
            Habilitar ejecución de múltiples contratos (modo especializado)
          </label>
          {batchMode && (
            <div className="mt-3 grid gap-3 rounded-xl border border-warn/40 p-3 sm:grid-cols-2">
              <Num label="Contratos por señal" value={cfg.batchSize} onChange={(v) => set("batchSize", v)} min={1} />
              <Num label="Máx. contratos abiertos" value={cfg.maxConcurrent} onChange={(v) => set("maxConcurrent", v)} min={1} />
              <Num label="Intervalo entre entradas (ms)" value={cfg.batchIntervalMs} onChange={(v) => set("batchIntervalMs", v)} min={500} />
              <div className="text-sm">
                <div className="label">Importe total / riesgo del lote</div>
                <div className="font-bold">{fmtMoney(cfg.stake * cfg.batchSize, currency)}</div>
                {cfg.stake * cfg.batchSize > cfg.maxRisk && <div className="text-xs text-down">Supera el riesgo máximo acumulado</div>}
              </div>
            </div>
          )}

          <div className="mt-4 rounded-xl bg-panel-2 p-3 text-xs text-muted">
            Condición obligatoria: el Neural Engine debe validar, con el pago real de Deriv y datos fuera de muestra, una ventaja estadística para el
            contrato propuesto. Si no, no se opera. Cada contrato pasa además por el Risk Shield. No se aumentan importes tras pérdidas.
          </div>
          {err && <p className="mt-3 text-sm text-down">{err}</p>}
          <div className="mt-4 grid grid-cols-3 gap-2">
            <button disabled={busy || (!!active && run?.status === "running")} onClick={() => act(run?.status === "paused" ? "resume" : "start")} className="btn-up py-4 text-base">
              <Play size={18} /> {run?.status === "paused" ? "Reanudar" : "Iniciar"}
            </button>
            <button disabled={busy || run?.status !== "running"} onClick={() => act("pause")} className="btn-ghost py-4 text-base"><Pause size={18} /> Pausar</button>
            <button disabled={busy || !active} onClick={() => act("stop")} className="btn-down py-4 text-base"><Square size={18} /> Detener</button>
          </div>
        </Section>
      </div>

      <div className="space-y-3">
        <Section title="Estado" right={run && <Badge tone={run.status === "running" ? "up" : run.status === "paused" ? "warn" : "muted"}>{run.status === "running" ? "En marcha" : run.status === "paused" ? "En pausa" : "Detenido"}</Badge>}>
          {run ? (
            <div className="space-y-2 text-sm">
              <div className="flex justify-between"><span className="text-muted">Mercado</span><b>{run.config.symbol}</b></div>
              <div className="flex justify-between"><span className="text-muted">Estrategia</span><b>{STRATEGIES.find((s) => s.id === run.config.strategy)?.name}</b></div>
              <div className="flex justify-between"><span className="text-muted">Operaciones</span><b>{run.tradesPlaced} / {run.config.maxTrades}</b></div>
              <div className="rounded-xl bg-panel-2 p-3"><span className="text-muted">Última decisión: </span>{run.lastDecision}</div>
            </div>
          ) : <p className="text-sm text-muted">Sin ejecución activa.</p>}
        </Section>
        <Section title="Ejecuciones recientes">
          <div className="space-y-2">
            {recent.map((r) => (
              <div key={r.id} className="rounded-xl bg-panel-2 p-3 text-sm">
                <div className="flex justify-between"><b>{r.config.symbol} · {r.config.strategy}</b><span className={Number(r.net) >= 0 ? "text-up" : "text-down"}>{fmtMoney(Number(r.net), currency)}</span></div>
                <div className="text-[11px] text-muted">{new Date(r.started_at).toLocaleString("es")} · {r.trades} op. · {r.stop_reason ?? r.status}</div>
              </div>
            ))}
            {!recent.length && <p className="text-sm text-muted">Aún no hay ejecuciones.</p>}
          </div>
        </Section>
      </div>
    </div>
  );
}
