import { env } from "../env";
import { singleton } from "../singleton";
import { DerivConnection } from "./connection";
import type { ContractsForEntry } from "../../shared/contracts";
import type { Tick } from "../../analysis/digits";

export interface ActiveSymbol {
  underlying_symbol: string;
  underlying_symbol_name: string;
  market: string;
  submarket: string;
  subgroup: string;
  pip_size: number;
  exchange_is_open: number;
  is_trading_suspended: number;
}

type TickListener = (t: Tick & { symbol: string; pipSize: number }) => void;

const BUFFER = 5000;

/**
 * Datos de mercado públicos de Deriv (sin autenticación) compartidos por todos los usuarios.
 * Mantiene un búfer de hasta 5.000 ticks por mercado sembrado con `ticks_history`.
 */
class MarketData {
  readonly conn = new DerivConnection({ label: "public", urlProvider: async () => env().DERIV_PUBLIC_WS });
  private symbolsCache: { at: number; data: ActiveSymbol[] } | null = null;
  private contractsCache = new Map<string, { at: number; data: ContractsForEntry[] }>();
  private buffers = new Map<string, Tick[]>();
  private pip = new Map<string, number>();
  private listeners = new Map<string, Set<TickListener>>();
  private forgets = new Map<string, () => Promise<void>>();
  private starting = new Map<string, Promise<void>>();

  async ready() {
    await this.conn.open();
  }

  async activeSymbols(): Promise<ActiveSymbol[]> {
    if (this.symbolsCache && Date.now() - this.symbolsCache.at < 10 * 60_000) return this.symbolsCache.data;
    await this.ready();
    const res = await this.conn.send<{ active_symbols: ActiveSymbol[] }>({ active_symbols: "brief" });
    this.symbolsCache = { at: Date.now(), data: res.active_symbols };
    for (const s of res.active_symbols) this.pip.set(s.underlying_symbol, s.pip_size);
    return res.active_symbols;
  }

  async contractsFor(symbol: string): Promise<ContractsForEntry[]> {
    const c = this.contractsCache.get(symbol);
    if (c && Date.now() - c.at < 10 * 60_000) return c.data;
    await this.ready();
    const res = await this.conn.send<{ contracts_for: { available: ContractsForEntry[] } }>({ contracts_for: symbol });
    this.contractsCache.set(symbol, { at: Date.now(), data: res.contracts_for.available });
    return res.contracts_for.available;
  }

  async history(symbol: string, count = 1000): Promise<{ ticks: Tick[]; pipSize: number }> {
    await this.ready();
    const res = await this.conn.send<any>({ ticks_history: symbol, end: "latest", count: Math.min(5000, count), style: "ticks" });
    const times: number[] = res.history?.times ?? [];
    const prices: number[] = res.history?.prices ?? [];
    const pipSize = res.pip_size ?? this.pip.get(symbol) ?? 0.01;
    this.pip.set(symbol, pipSize);
    return { ticks: times.map((t, i) => ({ epoch: t, quote: prices[i]! })), pipSize };
  }

  async candles(symbol: string, granularity: number, count = 500) {
    await this.ready();
    const res = await this.conn.send<any>({ ticks_history: symbol, end: "latest", count, style: "candles", granularity });
    return (res.candles ?? []) as { epoch: number; open: number; high: number; low: number; close: number }[];
  }

  pipSize(symbol: string) {
    return this.pip.get(symbol) ?? 0.01;
  }

  buffer(symbol: string): Tick[] {
    return this.buffers.get(symbol) ?? [];
  }

  /** Suscribe a ticks en tiempo real (con conteo de referencias). */
  async subscribe(symbol: string, fn: TickListener): Promise<() => void> {
    if (!this.listeners.has(symbol)) this.listeners.set(symbol, new Set());
    this.listeners.get(symbol)!.add(fn);
    if (!this.forgets.has(symbol)) {
      if (!this.starting.has(symbol)) this.starting.set(symbol, this.start(symbol).finally(() => this.starting.delete(symbol)));
      try {
        await this.starting.get(symbol);
      } catch (e) {
        this.listeners.get(symbol)?.delete(fn);
        throw e;
      }
    }
    return () => {
      const set = this.listeners.get(symbol);
      set?.delete(fn);
      if (set && set.size === 0) {
        // Se mantiene el stream 60 s por si vuelve a usarse (navegación entre páginas)
        setTimeout(() => {
          if ((this.listeners.get(symbol)?.size ?? 0) === 0) {
            this.forgets.get(symbol)?.().catch(() => undefined);
            this.forgets.delete(symbol);
            this.listeners.delete(symbol);
          }
        }, 60_000);
      }
    };
  }

  private async start(symbol: string) {
    const { ticks, pipSize } = await this.history(symbol, BUFFER);
    this.buffers.set(symbol, ticks);
    const { forget } = await this.conn.subscribe({ ticks: symbol }, (msg) => {
      const t = msg.tick;
      if (!t || typeof t.quote !== "number") return;
      const buf = this.buffers.get(symbol) ?? [];
      if (buf.length && buf[buf.length - 1]!.epoch >= t.epoch) return;
      buf.push({ epoch: t.epoch, quote: t.quote });
      if (buf.length > BUFFER) buf.splice(0, buf.length - BUFFER);
      this.buffers.set(symbol, buf);
      const ps = t.pip_size ?? pipSize;
      this.pip.set(symbol, ps);
      for (const l of this.listeners.get(symbol) ?? []) l({ symbol, epoch: t.epoch, quote: t.quote, pipSize: ps });
    });
    this.forgets.set(symbol, forget);
    // Tras una reconexión puede haber huecos: se vuelve a sembrar el histórico.
    this.conn.on("status", (s) => {
      if (s === "open" && this.forgets.has(symbol)) {
        this.history(symbol, BUFFER).then((h) => this.buffers.set(symbol, h.ticks)).catch(() => undefined);
      }
    });
  }
}

export const market = () => singleton("market", () => new MarketData());
