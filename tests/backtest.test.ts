import { describe, expect, it } from "vitest";
import { metricsOf, runBacktest } from "@/lib/analysis/backtest";
import { rng } from "@/lib/analysis/stats";

describe("backtesting", () => {
  it("is labeled as simulation and flags estimated payouts", () => {
    const r = rng(11);
    const digits = Array.from({ length: 2000 }, () => Math.floor(r() * 10));
    const res = runBacktest(digits, { strategy: "fixed", params: { kind: "EVEN" }, initialCapital: 100, stake: 1, durationTicks: 1 });
    expect(res.simulated).toBe(true);
    expect(res.usedEstimatedPayouts).toBe(true);
    expect(res.segments).toHaveLength(4);
    expect(res.randomBaseline.runs).toBe(30);
    expect(res.metrics.trades).toBeGreaterThan(500);
  });

  it("uses the real payout when provided and has no look-ahead", () => {
    // Secuencia: decide con dígitos pasados; el resultado es el tick N tras la entrada.
    const digits = Array.from({ length: 400 }, (_, i) => (i % 2 === 0 ? 2 : 3));
    const res = runBacktest(digits, { strategy: "differs_last", initialCapital: 100, stake: 1, durationTicks: 1, payouts: { "DIFFERS:2": 1.06, "DIFFERS:3": 1.06 }, randomRuns: 2 });
    expect(res.usedEstimatedPayouts).toBe(false);
    // Entrada en i+1, resultado en i+2 = misma paridad que i → Differs al último dígito pierde siempre
    expect(res.metrics.wins).toBe(0);
  });

  it("computes drawdown and streaks", () => {
    const t = (profit: number) => ({ index: 0, kind: "EVEN" as const, win: profit > 0, profit, equity: 0, payoutRatio: 1.95, estimatedPayout: false });
    const m = metricsOf([t(1), t(-1), t(-1), t(-1), t(1)], 10);
    expect(m.maxDrawdown).toBe(3);
    expect(m.longestLossStreak).toBe(3);
    expect(m.netProfit).toBe(-1);
  });
});
