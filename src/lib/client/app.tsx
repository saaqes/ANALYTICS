"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { api } from "./api";

export interface MarketInfo {
  symbol: string;
  name: string;
  market: string;
  submarket: string;
  subgroup: string;
  pipSize: number;
  open: boolean;
}

export interface Me {
  user: { id: string; email: string; name: string };
  deriv: {
    configured: boolean;
    connected: boolean;
    expired: boolean;
    expiresAt: string | null;
    status: string;
    activeAccountId: string | null;
    balance: number | null;
    accounts: { account_id: string; account_type: "demo" | "real"; currency: string; status: string; balance: string | null }[];
  };
  settings: {
    realTradingEnabled: boolean;
    realTradingAllowedByServer: boolean;
    preferences: { theme?: "dark" | "light"; voiceName?: string; voiceRate?: number; lang?: "es" | "en"; speak?: boolean; defaultSymbol?: string };
  };
  assistant: { llm: boolean; transcription: boolean };
}

interface AppCtx {
  me: Me | null;
  refresh: () => Promise<void>;
  symbol: string;
  setSymbol: (s: string) => void;
  markets: MarketInfo[];
  marketsError: string | null;
}

const Ctx = createContext<AppCtx | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [symbol, setSymbolState] = useState("R_75");
  const [markets, setMarkets] = useState<MarketInfo[]>([]);
  const [marketsError, setMarketsError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const m = await api<Me>("/api/auth/me");
    setMe(m);
    if (m.settings.preferences.defaultSymbol) setSymbolState((cur) => (cur === "R_75" ? m.settings.preferences.defaultSymbol! : cur));
  }, []);

  useEffect(() => {
    refresh().catch(() => undefined);
    api<{ symbols: MarketInfo[] }>("/api/markets")
      .then((r) => setMarkets(r.symbols))
      .catch((e) => setMarketsError(e.message));
  }, [refresh]);

  const setSymbol = useCallback((s: string) => {
    setSymbolState(s);
    api("/api/settings", { method: "PUT", json: { preferences: { defaultSymbol: s } } }).catch(() => undefined);
  }, []);

  return <Ctx.Provider value={{ me, refresh, symbol, setSymbol, markets, marketsError }}>{children}</Ctx.Provider>;
}

export function useApp() {
  const c = useContext(Ctx);
  if (!c) throw new Error("AppProvider ausente");
  return c;
}
