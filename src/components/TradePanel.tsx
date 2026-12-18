"use client";

import { useEffect, useMemo, useState } from "react";
import { Loader2, ShieldCheck, X } from "lucide-react";
import { api, fmtMoney, fmtPct } from "@/lib/client/api";
import { useApp } from "@/lib/client/app";
import { useRealtime } from "@/lib/client/realtime";
import { TRADE_KINDS, type KindAvailability, type TradeKind } from "@/lib/shared/contracts";
import { Badge } from "./ui";

interface QuoteRes {
  proposalId: string;
  askPrice: number;
  payout: number;
  potentialProfit: number;
  maxLoss: number;
  breakEven: number | null;
  theoretical: number | null;
  longcode: string;
  spot: number;
  currency: string;
  accountType: "demo" | "real";
  accountId: string;
}

const ORDER: TradeKind[] = ["RISE", "FALL", "EVEN", "ODD", "MATCHES", "DIFFERS", "OVER", "UNDER", "HIGHER", "LOWER", "TOUCH", "NOTOUCH"];
const UNIT_LABEL: Record<string, string> = { t: "ticks", s: "seg", m: "min", h: "horas", d: "días" };

/**
 * Modo manual: cada botón cotiza un único contrato y pide confirmación.
 * No hay ciclos, repeticiones ni lotes. Tras ejecutar, espera una nueva instrucción.
 */
export function TradePanel({ symbol }: { symbol: string }) {
  const { me } = useApp();
  const currency = useRealtime((s) => s.currency);
  const [kinds, setKinds] = useState<KindAvailability[] | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [kind, setKind] = useState<TradeKind>("RISE");
  const [stake, setStake] = useState(1);
  const [duration, setDuration] = useState(1);
  const [unit, setUnit] = useState<"t" | "s" | "m" | "h" | "d">("t");
  const [digit, setDigit] = useState(5);
  const [barrier, setBarrier] = useState("");
  const [quote, setQuote] = useState<(QuoteRes & { key: string; params: Record<string, unknown> }) | null>(null);
  const [busy, setBusy] = useState<"quote" | "buy" | null>(null);
  const [msg, setMsg] = useState<{ tone: "up" | "down" | "muted"; text: string } | null>(null);

  useEffect(() => {
    setKinds(null);
    setLoadErr(null);
    api<{ kinds: KindAvailability[] }>(`/api/markets/${symbol}/contracts`)
      .then((r) => {
        setKinds(r.kinds);
        if (!r.kinds.some((k) => k.kind === kind) && r.kinds[0]) setKind(r.kinds[0].kind);
      })
      .catch((e) => setLoadErr(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol]);

  const avail = useMemo(() => kinds?.find((k) => k.kind === kind) ?? null, [kinds, kind]);
  const info = TRADE_KINDS[kind];

  // Ajusta unidad, duración y barrera a lo admitido por el contrato
  useEffect(() => {
    if (!avail) return;
    if (avail.units.length && !avail.units.includes(unit)) setUnit(avail.units[0]!);
    if (avail.minDuration && avail.minDuration.unit === unit && duration < avail.minDuration.value) setDuration(avail.minDuration.value);
    if (avail.maxDuration && avail.maxDuration.unit === unit && duration > avail.maxDuration.value) setDuration(avail.maxDuration.value);
    if (info.needsBarrier && avail.defaultBarrier && !barrier) setBarrier(avail.defaultBarrier);
    if (info.digitRange && (digit < info.digitRange[0] || digit > info.digitRange[1])) setDigit(info.digitRange[0]);
  }, [avail, unit, duration, info, barrier, digit]);

  const requestQuote = async (k: TradeKind) => {
    setKind(k);
    const i = TRADE_KINDS[k];
    const params = {
      symbol, kind: k, stake, duration, durationUnit: unit,
      ...(i.needsDigit ? { digit } : {}),
      ...(i.needsBarrier ? { barrier: barrier || kinds?.find((x) => x.kind === k)?.defaultBarrier || undefined } : {}),
    };
    setBusy("quote");
    setMsg(null);
    try {
      const q = await api<QuoteRes>("/api/trade/quote", { method: "POST", json: params });
      setQuote({ ...q, key: crypto.randomUUID(), params });
    } catch (e) {
      setMsg({ tone: "down", text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  };

  const confirmBuy = async () => {
    if (!quote) return;
    setBusy("buy");
    try {
      const r = await api<{ trade: { contract_id: number }; duplicate: boolean }>("/api/trade/buy", {
        method: "POST",
        json: { params: quote.params, idempotencyKey: quote.key, expectedAccountId: quote.accountId },
      });
      setMsg({ tone: "up", text: `Contrato ${r.trade.contract_id} ejecutado. Esperando el resultado…` });
      setQuote(null);
    } catch (e) {
      setMsg({ tone: "down", text: (e as Error).message });
      setQuote(null);
    } finally {
      setBusy(null);
    }
  };

  if (me && !me.deriv.connected) {
    return (
      <div className="card p-4 text-sm">
        <p className="mb-3 text-muted">Conecta tu cuenta de Deriv para cotizar y operar.</p>
        <a href="/ajustes" className="btn-primary w-full">Conectar Deriv</a>
      </div>
    );
  }

  return (
    <div className="card space-y-3 p-4">
      {loadErr && <p className="text-sm text-down">{loadErr}</p>}
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="label">Importe ({currency})</label>
          <input type="number" min={avail?.minStake ?? 0.35} step="0.01" value={stake} onChange={(e) => setStake(Number(e.target.value))} className="input text-base font-bold" />
        </div>
        <div>
          <label className="label">Duración</label>
          <div className="flex gap-1">
            <input type="number" min={1} value={duration} onChange={(e) => setDuration(Math.max(1, Math.floor(Number(e.target.value))))} className="input text-base font-bold" />
            <select value={unit} onChange={(e) => setUnit(e.target.value as typeof unit)} className="input w-24">
              {(avail?.units.length ? avail.units : ["t"]).map((u) => <option key={u} value={u}>{UNIT_LABEL[u]}</option>)}
            </select>
          </div>
          {avail?.minDuration && <p className="mt-1 text-[10px] text-muted">mín {avail.minDuration.value}{avail.minDuration.unit} · máx {avail.maxDuration?.value}{avail.maxDuration?.unit}</p>}
        </div>
      </div>

      {info.needsDigit && (
        <div>
          <label className="label">Dígito</label>
          <div className="grid grid-cols-10 gap-1">
            {[...Array(10)].map((_, d) => {
              const ok = !info.digitRange || (d >= info.digitRange[0] && d <= info.digitRange[1]);
              return (
                <button key={d} disabled={!ok} onClick={() => setDigit(d)}
                  className={`rounded-lg py-2 text-sm font-bold ${digit === d ? "bg-accent text-white" : "bg-panel-2"} disabled:opacity-30`}>{d}</button>
              );
            })}
          </div>
        </div>
      )}
      {info.needsBarrier && (
        <div>
          <label className="label">Barrera (desplazamiento)</label>
          <input value={barrier} onChange={(e) => setBarrier(e.target.value)} placeholder={avail?.defaultBarrier ?? "+0.50"} className="input" />
        </div>
      )}

      <div className="grid grid-cols-2 gap-2">
        {!kinds && !loadErr && <div className="col-span-2 flex justify-center py-4 text-muted"><Loader2 className="animate-spin" /></div>}
        {kinds && ORDER.filter((k) => kinds.some((a) => a.kind === k)).map((k) => {
          const i = TRADE_KINDS[k];
          const cls = i.tone === "up" ? "btn-up" : i.tone === "down" ? "btn-down" : "btn-primary";
          return (
            <button key={k} disabled={busy !== null} onClick={() => requestQuote(k)}
              className={`${cls} py-3.5 text-base ${kind === k ? "ring-2 ring-fg/40" : ""}`}>
              {busy === "quote" && kind === k ? <Loader2 size={16} className="animate-spin" /> : null}
              {i.label}{i.needsDigit ? ` ${digit}` : ""}
            </button>
          );
        })}
        {kinds && kinds.length === 0 && <p className="col-span-2 text-sm text-muted">Este mercado no ofrece contratos compatibles.</p>}
      </div>

      {msg && <p className={`text-sm ${msg.tone === "up" ? "text-up" : msg.tone === "down" ? "text-down" : "text-muted"}`}>{msg.text}</p>}

      {quote && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center" onClick={() => busy !== "buy" && setQuote(null)}>
          <div className="fade-in pb-safe w-full max-w-md rounded-t-3xl border border-line bg-panel p-5 sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-center gap-2">
              <h3 className="text-lg font-bold">Confirmar {TRADE_KINDS[quote.params.kind as TradeKind].label}</h3>
              <Badge tone={quote.accountType === "real" ? "warn" : "accent"}>{quote.accountType === "real" ? "CUENTA REAL" : "DEMO"}</Badge>
              <button className="ml-auto text-muted" onClick={() => setQuote(null)} aria-label="Cerrar"><X /></button>
            </div>
            <p className="mb-4 text-sm text-muted">{quote.longcode}</p>
            <dl className="mb-4 grid grid-cols-2 gap-3 text-sm">
              <div><dt className="text-muted">Importe</dt><dd className="text-lg font-bold">{fmtMoney(quote.askPrice, quote.currency)}</dd></div>
              <div><dt className="text-muted">Pago potencial</dt><dd className="text-lg font-bold text-up">{fmtMoney(quote.payout, quote.currency)}</dd></div>
              <div><dt className="text-muted">Ganancia potencial</dt><dd className="font-semibold text-up">{fmtMoney(quote.potentialProfit, quote.currency)}</dd></div>
              <div><dt className="text-muted">Pérdida máxima</dt><dd className="font-semibold text-down">{fmtMoney(quote.maxLoss, quote.currency)}</dd></div>
              <div><dt className="text-muted">Prob. de equilibrio</dt><dd className="font-semibold">{fmtPct(quote.breakEven)}</dd></div>
              <div><dt className="text-muted">Prob. teórica</dt><dd className="font-semibold">{quote.theoretical != null ? fmtPct(quote.theoretical) : "No aplica"}</dd></div>
            </dl>
            <p className="mb-4 flex items-start gap-2 text-xs text-muted">
              <ShieldCheck size={14} className="mt-0.5 shrink-0 text-accent" />
              El Risk Shield verificará los límites antes de comprar. El precio puede variar; si Deriv no confirma, no se registrará como ejecutada.
            </p>
            <button disabled={busy === "buy"} onClick={confirmBuy} className={`${quote.accountType === "real" ? "btn-down" : "btn-primary"} w-full py-4 text-base`}>
              {busy === "buy" ? <Loader2 className="animate-spin" /> : null} Confirmar compra
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
