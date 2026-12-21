"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { api } from "./api";
import type { Tick } from "../analysis/digits";

/**
 * Estado en tiempo real recibido del backend por WebSocket (/ws). Todo dato de saldo, contratos y
 * resultados procede de Deriv a través del servidor; nada se simula ni se guarda en localStorage.
 */
export interface ContractUpdate {
  contract_id: number;
  status?: string;
  profit?: string | number;
  entry_spot?: string | number | null;
  entry_spot_time?: number | null;
  exit_spot?: string | number | null;
  exit_spot_time?: number | null;
  current_spot?: string;
  is_sold?: number;
  underlying_symbol?: string;
  contract_type?: string;
  buy_price?: string;
  payout?: string;
  date_start?: number;
  purchase_time?: number;
  tick_count?: number;
  tick_passed?: number;
  barrier?: string | null;
}

interface State {
  ws: "connecting" | "open" | "closed";
  deriv: string;
  accountId: string | null;
  balance: number | null;
  currency: string;
  ticks: Record<string, { ticks: Tick[]; pipSize: number }>;
  contracts: Record<number, ContractUpdate>;
  lastTrade: Record<string, unknown> | null;
  risk: Record<string, unknown> | null;
  auto: Record<string, unknown> | null;
  errors: { id: number; message: string }[];
  version: number;
}

const MAX_TICKS = 5000;

class Store {
  state: State = {
    ws: "closed", deriv: "unknown", accountId: null, balance: null, currency: "USD", ticks: {}, contracts: {},
    lastTrade: null, risk: null, auto: null, errors: [], version: 0,
  };
  private listeners = new Set<() => void>();
  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  get = () => this.state;
  set(patch: Partial<State>) {
    this.state = { ...this.state, ...patch, version: this.state.version + 1 };
    this.listeners.forEach((l) => l());
  }
}

interface Ctx {
  store: Store;
  watch: (symbol: string) => () => void;
  dismissError: (id: number) => void;
}

const RealtimeContext = createContext<Ctx | null>(null);

export function RealtimeProvider({ children }: { children: React.ReactNode }) {
  const store = useMemo(() => new Store(), []);
  const wsRef = useRef<WebSocket | null>(null);
  const watchers = useRef(new Map<string, number>());
  const errId = useRef(0);

  const send = useCallback((msg: unknown) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) wsRef.current.send(JSON.stringify(msg));
  }, []);

  useEffect(() => {
    let stopped = false;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout>;
    const connect = () => {
      store.set({ ws: "connecting" });
      const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
      wsRef.current = ws;
      ws.onopen = () => {
        attempt = 0;
        store.set({ ws: "open" });
        for (const symbol of watchers.current.keys()) send({ type: "subscribe_ticks", symbol });
      };
      ws.onmessage = (e) => {
        const ev = JSON.parse(e.data);
        const s = store.state;
        switch (ev.type) {
          case "tick": {
            const cur = s.ticks[ev.symbol] ?? { ticks: [], pipSize: ev.pipSize };
            const last = cur.ticks[cur.ticks.length - 1];
            if (last && last.epoch >= ev.epoch) return;
            const ticks = [...cur.ticks, { epoch: ev.epoch, quote: ev.quote }];
            if (ticks.length > MAX_TICKS) ticks.splice(0, ticks.length - MAX_TICKS);
            store.set({ ticks: { ...s.ticks, [ev.symbol]: { ticks, pipSize: ev.pipSize } } });
            break;
          }
          case "connection":
            store.set({ deriv: ev.status, accountId: ev.accountId ?? s.accountId });
            break;
          case "balance":
            store.set({ balance: ev.balance, currency: ev.currency, accountId: ev.accountId });
            break;
          case "contract":
            store.set({ contracts: { ...s.contracts, [ev.contract.contract_id]: ev.contract } });
            break;
          case "trade":
            store.set({ lastTrade: ev.trade });
            break;
          case "risk":
            store.set({ risk: ev.session });
            break;
          case "auto":
            store.set({ auto: ev.run });
            break;
          case "error": {
            const id = ++errId.current;
            store.set({ errors: [...s.errors.slice(-3), { id, message: ev.message }] });
            setTimeout(() => store.set({ errors: store.state.errors.filter((x) => x.id !== id) }), 10_000);
            break;
          }
        }
      };
      ws.onclose = () => {
        store.set({ ws: "closed" });
        if (stopped) return;
        const delay = Math.min(15_000, 500 * 2 ** attempt++) * (0.5 + Math.random() / 2);
        timer = setTimeout(connect, delay);
      };
    };
    connect();
    const onOnline = () => {
      if (wsRef.current?.readyState !== WebSocket.OPEN) {
        clearTimeout(timer);
        attempt = 0;
        connect();
      }
    };
    window.addEventListener("online", onOnline);
    return () => {
      stopped = true;
      clearTimeout(timer);
      window.removeEventListener("online", onOnline);
      wsRef.current?.close();
    };
  }, [store, send]);

  const watch = useCallback(
    (symbol: string) => {
      const n = watchers.current.get(symbol) ?? 0;
      watchers.current.set(symbol, n + 1);
      if (n === 0) {
        // Siembra con el histórico oficial y luego suscribe al stream
        api<{ ticks: Tick[]; pipSize: number }>(`/api/markets/${symbol}/history?count=1000`)
          .then((h) => {
            const cur = store.state.ticks[symbol]?.ticks ?? [];
            const lastHist = h.ticks[h.ticks.length - 1]?.epoch ?? 0;
            const merged = [...h.ticks, ...cur.filter((t) => t.epoch > lastHist)];
            store.set({ ticks: { ...store.state.ticks, [symbol]: { ticks: merged, pipSize: h.pipSize } } });
          })
          .catch((e) => store.set({ errors: [...store.state.errors, { id: ++errId.current, message: e.message }] }));
        send({ type: "subscribe_ticks", symbol });
      }
      return () => {
        const m = (watchers.current.get(symbol) ?? 1) - 1;
        if (m <= 0) {
          watchers.current.delete(symbol);
          send({ type: "unsubscribe_ticks", symbol });
        } else watchers.current.set(symbol, m);
      };
    },
    [send, store],
  );

  const dismissError = useCallback((id: number) => store.set({ errors: store.state.errors.filter((e) => e.id !== id) }), [store]);

  return <RealtimeContext.Provider value={{ store, watch, dismissError }}>{children}</RealtimeContext.Provider>;
}

export function useRealtime<T>(selector: (s: State) => T): T {
  const ctx = useContext(RealtimeContext);
  if (!ctx) throw new Error("RealtimeProvider ausente");
  const get = useCallback(() => selector(ctx.store.get()), [ctx, selector]);
  return useSyncExternalStore(ctx.store.subscribe, get, get);
}

export function useRealtimeActions() {
  const ctx = useContext(RealtimeContext);
  if (!ctx) throw new Error("RealtimeProvider ausente");
  return ctx;
}

const EMPTY = { ticks: [] as Tick[], pipSize: 0.01 };

/** Ticks de un mercado (histórico + tiempo real). */
export function useTicks(symbol: string | null) {
  const { watch } = useRealtimeActions();
  useEffect(() => (symbol ? watch(symbol) : undefined), [symbol, watch]);
  return useRealtime(useCallback((s: State) => (symbol ? s.ticks[symbol] ?? EMPTY : EMPTY), [symbol]));
}
