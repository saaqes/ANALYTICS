import { z } from "zod";
import { authed, ApiError } from "@/lib/server/http";
import { market } from "@/lib/server/deriv/market";
import { sessions } from "@/lib/server/deriv/session";
import { quote } from "@/lib/server/trading/service";
import { runBacktest } from "@/lib/analysis/backtest";
import { decimalsFromPip, lastDigit, type Tick } from "@/lib/analysis/digits";
import type { TradeKind } from "@/lib/shared/contracts";

const schema = z.object({
  symbol: z.string().regex(/^\w{2,30}$/),
  ticks: z.number().int().min(500).max(20_000),
  /** Fin del periodo histórico (epoch s). Vacío = ahora. Permite probar distintos periodos. */
  endEpoch: z.number().int().positive().optional(),
  strategy: z.enum(["neural", "parity_bias", "differs_last", "fixed", "random"]),
  kind: z.enum(["MATCHES", "DIFFERS", "EVEN", "ODD", "OVER", "UNDER"]).optional(),
  digit: z.number().int().min(0).max(9).optional(),
  initialCapital: z.number().positive().max(1_000_000),
  stake: z.number().positive().max(10_000),
  durationTicks: z.number().int().min(1).max(10),
  useRealPayouts: z.boolean().default(true),
});

/** Descarga ticks oficiales paginando hacia atrás (máx. 5.000 por solicitud). */
async function fetchTicks(symbol: string, total: number, endEpoch?: number) {
  const m = market();
  await m.ready();
  let end: number | "latest" = endEpoch ?? "latest";
  const out: Tick[] = [];
  let pipSize = m.pipSize(symbol);
  while (out.length < total) {
    const res = await m.conn.send<any>({ ticks_history: symbol, end: String(end), count: Math.min(5000, total - out.length), style: "ticks" });
    const times: number[] = res.history?.times ?? [];
    const prices: number[] = res.history?.prices ?? [];
    pipSize = res.pip_size ?? pipSize;
    if (!times.length) break;
    const chunk = times.map((t, i) => ({ epoch: t, quote: prices[i]! })).filter((t) => !out.length || t.epoch < out[0]!.epoch);
    if (!chunk.length) break;
    out.unshift(...chunk);
    end = chunk[0]!.epoch - 1;
  }
  return { ticks: out, pipSize };
}

export const POST = authed({ name: "backtest", limit: 10, schema }, async ({ user, body }) => {
  if (body.strategy === "fixed" && !body.kind) throw new ApiError(400, "ValidationError", "La estrategia fija requiere un contrato");
  const { ticks, pipSize } = await fetchTicks(body.symbol, body.ticks, body.endEpoch);
  if (ticks.length < 500) throw new ApiError(422, "NotEnoughData", "Deriv devolvió muy pocos ticks para este periodo");
  const dec = decimalsFromPip(pipSize);
  const digits = ticks.map((t) => lastDigit(t.quote, dec));

  // Pagos reales: cotizaciones actuales de Deriv (sin compra), si hay cuenta conectada.
  const payouts: Record<string, number> = {};
  const quoted: string[] = [];
  if (body.useRealPayouts && (await sessions().get(user.id))) {
    const want: { kind: TradeKind; digit?: number }[] =
      body.strategy === "fixed" ? [{ kind: body.kind!, digit: body.digit }]
      : body.strategy === "differs_last" ? [{ kind: "DIFFERS", digit: 0 }]
      : body.strategy === "neural" ? [{ kind: "EVEN" }, { kind: "ODD" }, { kind: "DIFFERS", digit: 0 }, { kind: "MATCHES", digit: 0 }]
      : [{ kind: "EVEN" }, { kind: "ODD" }];
    for (const w of want) {
      try {
        const q = await quote(user.id, { symbol: body.symbol, kind: w.kind, digit: w.digit, stake: body.stake, duration: body.durationTicks, durationUnit: "t" });
        const ratio = q.payout / q.askPrice;
        quoted.push(`${w.kind}${w.digit != null ? ":" + w.digit : ""}`);
        if (w.kind === "DIFFERS" || w.kind === "MATCHES") for (let d = 0; d <= 9; d++) payouts[`${w.kind}:${d}`] = ratio;
        else payouts[w.digit != null ? `${w.kind}:${w.digit}` : w.kind] = ratio;
      } catch {
        /* sin cotización: se usará estimación identificada */
      }
    }
  }

  const result = runBacktest(digits, {
    strategy: body.strategy,
    params: { kind: body.kind, digit: body.digit },
    initialCapital: body.initialCapital,
    stake: body.stake,
    durationTicks: body.durationTicks,
    payouts,
  });
  return {
    ...result,
    symbol: body.symbol,
    period: { from: ticks[0]!.epoch, to: ticks[ticks.length - 1]!.epoch },
    quotedPayouts: quoted,
  };
});
