"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AreaSeries, CandlestickSeries, ColorType, createChart, createSeriesMarkers, LineSeries,
  type IChartApi, type ISeriesApi, type ISeriesMarkersPluginApi, type SeriesMarker, type Time, type UTCTimestamp,
} from "lightweight-charts";
import { Maximize2, Minimize2 } from "lucide-react";
import { useTicks, useRealtime, type ContractUpdate } from "@/lib/client/realtime";
import { api } from "@/lib/client/api";
import { bollinger, ema, sma, ticksToCandles, type Candle } from "@/lib/analysis/indicators";
import { decimalsFromPip } from "@/lib/analysis/digits";

export interface ChartTrade {
  contract_id: number | string | null;
  entry_time?: string | null;
  exit_time?: string | null;
  entry_spot?: string | null;
  exit_spot?: string | null;
  status: string;
  profit?: string | number | null;
  contract_type?: string;
}

const FRAMES = [
  { id: "ticks", label: "Ticks", g: 0 },
  { id: "1m", label: "1m", g: 60 },
  { id: "5m", label: "5m", g: 300 },
  { id: "15m", label: "15m", g: 900 },
  { id: "1h", label: "1h", g: 3600 },
] as const;

type Frame = (typeof FRAMES)[number]["id"];

function cssVar(name: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || "#888";
}

export function MarketChart({ symbol, trades = [], height = 420 }: { symbol: string; trades?: ChartTrade[]; height?: number }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const elRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const mainRef = useRef<ISeriesApi<"Area"> | ISeriesApi<"Candlestick"> | null>(null);
  const indRefs = useRef<ISeriesApi<"Line">[]>([]);
  const markersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const [frame, setFrame] = useState<Frame>("ticks");
  const [candles, setCandles] = useState<Candle[]>([]);
  const [ind, setInd] = useState({ sma: false, ema: false, bb: false });
  const [full, setFull] = useState(false);
  const { ticks, pipSize } = useTicks(symbol);
  const contracts = useRealtime((s) => s.contracts);
  const g = FRAMES.find((f) => f.id === frame)!.g;
  const decimals = decimalsFromPip(pipSize);

  // Velas oficiales de Deriv para temporalidades > ticks
  useEffect(() => {
    if (!g) return;
    let cancel = false;
    api<{ candles: { epoch: number; open: number; high: number; low: number; close: number }[] }>(`/api/markets/${symbol}/history?granularity=${g}&count=500`)
      .then((r) => !cancel && setCandles(r.candles.map((c) => ({ time: c.epoch, open: c.open, high: c.high, low: c.low, close: c.close }))))
      .catch(() => !cancel && setCandles([]));
    return () => {
      cancel = true;
    };
  }, [symbol, g]);

  // Crear / recrear el gráfico
  useEffect(() => {
    const el = elRef.current!;
    const chart = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: cssVar("--muted"), fontSize: 11 },
      grid: { vertLines: { color: cssVar("--border") + "55" }, horzLines: { color: cssVar("--border") + "55" } },
      rightPriceScale: { borderColor: cssVar("--border") },
      timeScale: { borderColor: cssVar("--border"), timeVisible: true, secondsVisible: g === 0 },
      crosshair: { mode: 0 },
      localization: { priceFormatter: (p: number) => p.toFixed(decimals) },
    });
    chartRef.current = chart;
    const accent = cssVar("--accent");
    const main = g
      ? chart.addSeries(CandlestickSeries, {
          upColor: cssVar("--up"), downColor: cssVar("--down"), borderVisible: false,
          wickUpColor: cssVar("--up"), wickDownColor: cssVar("--down"),
        })
      : chart.addSeries(AreaSeries, { lineColor: accent, topColor: accent + "55", bottomColor: accent + "05", lineWidth: 2 });
    mainRef.current = main;
    markersRef.current = createSeriesMarkers(main as ISeriesApi<"Area">, []);
    indRefs.current = [];
    return () => {
      chart.remove();
      chartRef.current = null;
      mainRef.current = null;
      markersRef.current = null;
    };
  }, [g, decimals]);

  // Datos: ticks (línea) o velas (históricas + agregación en vivo)
  const series = useMemo(() => {
    if (!g) return ticks.map((t) => ({ time: t.epoch, value: t.quote }));
    if (!candles.length) return ticksToCandles(ticks, g);
    const lastC = candles[candles.length - 1]!.time;
    const live = ticksToCandles(ticks.filter((t) => t.epoch >= lastC), g);
    const merged = [...candles];
    for (const c of live) {
      const i = merged.findIndex((m) => m.time === c.time);
      if (i >= 0) {
        const m = merged[i]!;
        merged[i] = { time: c.time, open: m.open, high: Math.max(m.high, c.high), low: Math.min(m.low, c.low), close: c.close };
      } else merged.push(c);
    }
    return merged;
  }, [ticks, candles, g]);

  useEffect(() => {
    const main = mainRef.current;
    if (!main) return;
    (main as ISeriesApi<"Area">).setData(series.map((d) => ({ ...d, time: d.time as UTCTimestamp })) as never);
  }, [series]);

  // Indicadores técnicos
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    for (const s of indRefs.current) chart.removeSeries(s);
    indRefs.current = [];
    const closes = series.map((d) => ("close" in d ? d.close : d.value));
    const times = series.map((d) => d.time);
    const add = (vals: (number | null)[], color: string) => {
      const s = chart.addSeries(LineSeries, { color, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
      s.setData(vals.flatMap((v, i) => (v == null ? [] : [{ time: times[i] as UTCTimestamp, value: v }])));
      indRefs.current.push(s);
    };
    if (ind.sma) add(sma(closes, 20), "#f5b700");
    if (ind.ema) add(ema(closes, 50), "#c06bff");
    if (ind.bb) {
      const b = bollinger(closes, 20, 2);
      add(b.upper, "#19c3ff");
      add(b.lower, "#19c3ff");
    }
  }, [series, ind]);

  // Marcadores de entrada y resultado de cada operación
  useEffect(() => {
    const mk = markersRef.current;
    if (!mk || !series.length) return;
    const times = series.map((d) => d.time);
    const snap = (t: number) => {
      const tt = g ? Math.floor(t / g) * g : t;
      let lo = 0, hi = times.length - 1;
      if (tt < times[0]! || tt > times[hi]! + (g || 2)) return null;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (times[mid]! <= tt) lo = mid;
        else hi = mid - 1;
      }
      return times[lo]!;
    };
    const items: { entry?: number; exit?: number; status?: string; profit?: number; id: string }[] = [];
    const seen = new Set<string>();
    for (const c of Object.values(contracts) as ContractUpdate[]) {
      if (c.underlying_symbol && c.underlying_symbol !== symbol) continue;
      seen.add(String(c.contract_id));
      items.push({ id: String(c.contract_id), entry: c.entry_spot_time ?? undefined, exit: c.is_sold ? c.exit_spot_time ?? undefined : undefined, status: c.status, profit: Number(c.profit) });
    }
    for (const t of trades) {
      if (seen.has(String(t.contract_id))) continue;
      items.push({
        id: String(t.contract_id), entry: t.entry_time ? Date.parse(t.entry_time) / 1000 : undefined,
        exit: t.exit_time ? Date.parse(t.exit_time) / 1000 : undefined, status: t.status, profit: Number(t.profit),
      });
    }
    const markers: SeriesMarker<Time>[] = [];
    for (const it of items) {
      const e = it.entry ? snap(it.entry) : null;
      if (e != null) markers.push({ time: e as UTCTimestamp, position: "belowBar", shape: "arrowUp", color: cssVar("--accent"), text: "Entrada" });
      const x = it.exit ? snap(it.exit) : null;
      if (x != null) {
        const won = (it.profit ?? 0) > 0;
        markers.push({ time: x as UTCTimestamp, position: "aboveBar", shape: "circle", color: won ? cssVar("--up") : cssVar("--down"), text: `${won ? "+" : ""}${(it.profit ?? 0).toFixed(2)}` });
      }
    }
    markers.sort((a, b) => (a.time as number) - (b.time as number));
    mk.setMarkers(markers);
  }, [contracts, trades, series, symbol, g]);

  useEffect(() => {
    const onFs = () => setFull(document.fullscreenElement === wrapRef.current);
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  const last = ticks[ticks.length - 1];
  const prev = ticks[ticks.length - 2];
  const up = last && prev ? last.quote >= prev.quote : true;

  return (
    <div ref={wrapRef} className="card flex flex-col overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
        <div className="mr-auto flex items-baseline gap-2">
          <span className={`text-xl font-bold tabular-nums ${up ? "text-up" : "text-down"}`}>{last ? last.quote.toFixed(decimals) : "—"}</span>
          <span className="text-xs text-muted">{symbol}</span>
        </div>
        <div className="flex rounded-xl bg-panel-2 p-0.5">
          {FRAMES.map((f) => (
            <button key={f.id} onClick={() => setFrame(f.id)} className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${frame === f.id ? "bg-accent text-white" : "text-muted"}`}>
              {f.label}
            </button>
          ))}
        </div>
        <div className="flex rounded-xl bg-panel-2 p-0.5">
          {(["sma", "ema", "bb"] as const).map((k) => (
            <button key={k} onClick={() => setInd((s) => ({ ...s, [k]: !s[k] }))} className={`rounded-lg px-2 py-1 text-xs font-semibold uppercase ${ind[k] ? "bg-accent text-white" : "text-muted"}`}>
              {k === "sma" ? "SMA20" : k === "ema" ? "EMA50" : "BB"}
            </button>
          ))}
        </div>
        <button
          onClick={() => (full ? document.exitFullscreen() : wrapRef.current?.requestFullscreen?.())}
          className="rounded-lg p-1.5 text-muted hover:text-fg" aria-label="Pantalla completa">
          {full ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
        </button>
      </div>
      <div ref={elRef} style={{ height: full ? "calc(100dvh - 50px)" : height }} className="w-full" />
    </div>
  );
}
