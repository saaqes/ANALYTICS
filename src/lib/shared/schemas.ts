import { z } from "zod";
import { ALL_KINDS } from "./contracts";

export const tradeInputSchema = z.object({
  symbol: z.string().regex(/^\w{2,30}$/),
  kind: z.enum(ALL_KINDS as [string, ...string[]]).transform((k) => k as (typeof ALL_KINDS)[number]),
  stake: z.number().positive().max(100_000),
  duration: z.number().int().positive().max(100_000),
  durationUnit: z.enum(["t", "s", "m", "h", "d"]),
  digit: z.number().int().min(0).max(9).optional(),
  barrier: z.string().regex(/^[+-]?\d+(\.\d+)?$/).max(20).optional(),
});

export type TradeInput = z.infer<typeof tradeInputSchema>;
