import { authed, ApiError } from "@/lib/server/http";
import { market } from "@/lib/server/deriv/market";
import { sessions } from "@/lib/server/deriv/session";
import { quote } from "@/lib/server/trading/service";
import { decimalsFromPip, lastDigit } from "@/lib/analysis/digits";
import { runNeuralEngine } from "@/lib/analysis/neural";
import type { TradeKind } from "@/lib/shared/contracts";
import { singleton } from "@/lib/server/singleton";

/** Pagos cotizados por usuario/mercado/horizonte, 2 min (respeta el límite de 80 cotizaciones/min de Deriv). */
const payoutCache = () => singleton("neuralPayouts", () => new Map<string, { at: number; payouts: Record<string, number> }>());

/**
 * Neural Engine en el servidor, con pagos reales de Deriv cuando hay cuenta conectada.
 * Los pagos de Matches/Differs son iguales para todos los dígitos; Over/Under dependen del dígito.
 */
export const GET = authed({ name: "neural", limit: 20 }, async ({ user, req }, params) => {
  const symbol = params.symbol ?? "";
  if (!/^\w{2,30}$/.test(symbol)) throw new ApiError(400, "ValidationError", "Mercado inválido");
  const horizon = Math.min(10, Math.max(1, Number(new URL(req.url).searchParams.get("horizon") ?? 1)));
  const unsub = await market().subscribe(symbol, () => undefined);
  setTimeout(unsub, 5 * 60_000);
  const ticks = market().buffer(symbol);
  const dec = decimalsFromPip(market().pipSize(symbol));
  const digits = ticks.map((t) => lastDigit(t.quote, dec));

  const cacheKey = `${user.id}:${symbol}:${horizon}`;
  const cached = payoutCache().get(cacheKey);
  const payouts: Record<string, number> = cached && Date.now() - cached.at < 120_000 ? cached.payouts : {};
  if (!Object.keys(payouts).length && (await sessions().get(user.id))) {
    const asks: { kind: TradeKind; digit?: number; keys: string[] }[] = [
      { kind: "EVEN", keys: ["EVEN"] },
      { kind: "ODD", keys: ["ODD"] },
      { kind: "MATCHES", digit: 0, keys: [...Array(10)].map((_, d) => `MATCHES:${d}`) },
      { kind: "DIFFERS", digit: 0, keys: [...Array(10)].map((_, d) => `DIFFERS:${d}`) },
      ...[...Array(9)].map((_, d) => ({ kind: "OVER" as TradeKind, digit: d, keys: [`OVER:${d}`] })),
      ...[...Array(9)].map((_, d) => ({ kind: "UNDER" as TradeKind, digit: d + 1, keys: [`UNDER:${d + 1}`] })),
    ];
    await Promise.all(
      asks.map(async (a) => {
        try {
          const q = await quote(user.id, { symbol, kind: a.kind, digit: a.digit, stake: 1, duration: horizon, durationUnit: "t" });
          for (const k of a.keys) payouts[k] = q.payout / q.askPrice;
        } catch {
          /* contrato no disponible o sin conexión: queda sin pago */
        }
      }),
    );
    payoutCache().set(cacheKey, { at: Date.now(), payouts });
  }
  return runNeuralEngine(symbol, digits, { horizon, payouts });
});
