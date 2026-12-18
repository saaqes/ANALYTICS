import { describe, expect, it } from "vitest";
import { analyzeDigits, decimalsFromPip, lastDigit, windowStats } from "@/lib/analysis/digits";

describe("digit analyzer", () => {
  it("keeps trailing zeros according to pip size", () => {
    expect(decimalsFromPip(0.01)).toBe(2);
    expect(decimalsFromPip(0.001)).toBe(3);
    expect(lastDigit(1234.5, 2)).toBe(0);
    expect(lastDigit(1234.57, 2)).toBe(7);
    expect(lastDigit(987.123, 3)).toBe(3);
  });

  it("counts frequencies and parity per window", () => {
    const digits = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 9, 9];
    const w = windowStats(digits, 10);
    expect(w.n).toBe(10);
    expect(w.counts[9]).toBe(3);
    expect(w.most).toEqual([9]);
    expect(w.even + w.odd).toBeCloseTo(1);
    expect(w.over[4]).toBeCloseTo(0.7); // últimos 10: [2..9,9,9] → 5,6,7,8,9,9,9
  });

  it("computes gaps since each digit and streaks", () => {
    const ticks = [1.11, 1.12, 1.13, 1.13, 1.13].map((q, i) => ({ epoch: i, quote: q }));
    const a = analyzeDigits(ticks, 2);
    expect(a.last).toBe(3);
    expect(a.gaps[3]).toBe(0);
    expect(a.gaps[2]).toBe(3);
    expect(a.gaps[0]).toBeNull();
    expect(a.streak.length).toBe(3);
    expect(a.sampleQuality).toBe("insuficiente");
  });

  it("flags strongly biased samples as anomalies", () => {
    const ticks = Array.from({ length: 1000 }, (_, i) => ({ epoch: i, quote: 100 + (i % 3 === 0 ? 0.07 : (i % 10) / 100) }));
    const a = analyzeDigits(ticks, 2);
    expect(a.anomalies.length).toBeGreaterThan(0);
  });
});
