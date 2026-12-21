import { describe, expect, it } from "vitest";
import { binomialTest, chiSquarePValue, chiSquareUniform, normalQuantile, runsTest, wilson } from "@/lib/analysis/stats";

describe("stats", () => {
  it("chi-square p-values match reference tables", () => {
    expect(chiSquarePValue(16.919, 9)).toBeCloseTo(0.05, 3);
    expect(chiSquarePValue(21.666, 9)).toBeCloseTo(0.01, 3);
    expect(chiSquarePValue(3.841, 1)).toBeCloseTo(0.05, 3);
  });

  it("uniform counts give p≈1", () => {
    expect(chiSquareUniform(Array(10).fill(100)).pValue).toBeCloseTo(1, 6);
  });

  it("normal quantile", () => {
    expect(normalQuantile(0.975)).toBeCloseTo(1.959964, 5);
  });

  it("wilson interval contains the proportion and shrinks with n", () => {
    const [lo, hi] = wilson(50, 100);
    expect(lo).toBeLessThan(0.5);
    expect(hi).toBeGreaterThan(0.5);
    const [lo2, hi2] = wilson(5000, 10000);
    expect(hi2 - lo2).toBeLessThan(hi - lo);
    expect(wilson(0, 0)).toEqual([0, 1]);
  });

  it("binomial test", () => {
    expect(binomialTest(5, 10, 0.5)).toBeCloseTo(1, 6);
    expect(binomialTest(0, 10, 0.5)).toBeCloseTo(0.001953, 5);
    expect(binomialTest(70, 100, 0.5)).toBeLessThan(0.001);
  });

  it("runs test detects alternation", () => {
    const alt = Array.from({ length: 200 }, (_, i) => i % 2 === 0);
    expect(runsTest(alt).pValue).toBeLessThan(0.001);
  });
});
