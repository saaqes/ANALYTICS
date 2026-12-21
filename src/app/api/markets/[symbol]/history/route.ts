import { authed, ApiError } from "@/lib/server/http";
import { market } from "@/lib/server/deriv/market";

const GRANS = [60, 120, 180, 300, 600, 900, 1800, 3600, 7200, 14400, 28800, 86400];

export const GET = authed({ name: "history", limit: 60 }, async ({ req }, params) => {
  const symbol = params.symbol ?? "";
  if (!/^\w{2,30}$/.test(symbol)) throw new ApiError(400, "ValidationError", "Mercado inválido");
  const sp = new URL(req.url).searchParams;
  const granularity = Number(sp.get("granularity") ?? 0);
  if (granularity) {
    if (!GRANS.includes(granularity)) throw new ApiError(400, "ValidationError", "Temporalidad no admitida");
    return { symbol, candles: await market().candles(symbol, granularity, Math.min(1000, Number(sp.get("count") ?? 500))) };
  }
  const h = await market().history(symbol, Math.min(5000, Number(sp.get("count") ?? 1000)));
  return { symbol, ...h };
});
