import { z } from "zod";

export const autoConfigSchema = z.object({
  strategy: z.enum(["neural", "parity_bias", "differs_last", "fixed"]),
  symbol: z.string().regex(/^\w{2,30}$/),
  stake: z.number().positive().max(10_000),
  durationTicks: z.number().int().min(1).max(10).default(1),
  kind: z.enum(["MATCHES", "DIFFERS", "EVEN", "ODD", "OVER", "UNDER"]).optional(),
  digit: z.number().int().min(0).max(9).optional(),
  maxTrades: z.number().int().min(1).max(1000),
  maxLoss: z.number().positive(),
  profitTarget: z.number().positive().nullable().default(null),
  maxRuntimeMin: z.number().int().min(1).max(24 * 60),
  maxRisk: z.number().positive(),
  maxConcurrent: z.number().int().min(1).max(20).default(1),
  /** Entradas por señal (lote). 1 = sin lote. */
  batchSize: z.number().int().min(1).max(20).default(1),
  batchIntervalMs: z.number().int().min(500).max(60_000).default(2000),
  minSample: z.number().int().min(300).max(5000).default(1000),
});

export type AutoConfig = z.infer<typeof autoConfigSchema>;
