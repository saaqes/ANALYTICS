import { authed } from "@/lib/server/http";
import { market } from "@/lib/server/deriv/market";

export const GET = authed({ name: "markets", limit: 60 }, async () => {
  const symbols = await market().activeSymbols();
  return {
    symbols: symbols
      .filter((s) => s.is_trading_suspended === 0)
      .map((s) => ({
        symbol: s.underlying_symbol, name: s.underlying_symbol_name, market: s.market, submarket: s.submarket,
        subgroup: s.subgroup, pipSize: s.pip_size, open: s.exchange_is_open === 1,
      })),
  };
});
