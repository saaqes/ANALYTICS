import { describe, expect, it } from "vitest";
import { fitLogistic, predict, runNeuralEngine } from "@/lib/analysis/neural";
import { rng } from "@/lib/analysis/stats";

function uniformDigits(n: number, seed = 7) {
  const r = rng(seed);
  return Array.from({ length: n }, () => Math.floor(r() * 10));
}

const fairishPayouts = { EVEN: 1.95, ODD: 1.95, ...Object.fromEntries([...Array(10)].flatMap((_, d) => [[`DIFFERS:${d}`, 1.06], [`MATCHES:${d}`, 9.0]])) };

describe("Neural Engine", () => {
  it("does not invent an edge on uniform random data", () => {
    const rep = runNeuralEngine("TEST", uniformDigits(5000), { payouts: fairishPayouts });
    expect(rep.results.some((r) => r.status === "VALIDATED")).toBe(false);
    expect(rep.decision.trade).toBe(false);
  });

  it("stays in ANALYZING with too little data", () => {
    const rep = runNeuralEngine("TEST", uniformDigits(100));
    expect(rep.results.every((r) => r.status === "ANALYZING")).toBe(true);
    expect(rep.decision.trade).toBe(false);
  });

  it("validates a real, persistent edge out of sample", () => {
    const r = rng(3);
    // 70 % pares
    const digits = Array.from({ length: 5000 }, () => {
      const even = r() < 0.7;
      const k = Math.floor(r() * 5);
      return even ? k * 2 : k * 2 + 1;
    });
    const rep = runNeuralEngine("TEST", digits, { payouts: fairishPayouts });
    const even = rep.results.find((x) => x.kind === "EVEN")!;
    expect(even.status).toBe("VALIDATED");
    expect(even.estimateCI![0]).toBeGreaterThan(1 / 1.95);
    expect(rep.decision.trade).toBe(true);
    const odd = rep.results.find((x) => x.kind === "ODD")!;
    expect(odd.status).not.toBe("VALIDATED");
  });

  it("without payout data it cannot validate", () => {
    const r = rng(3);
    const digits = Array.from({ length: 3000 }, () => (r() < 0.8 ? 2 : 3));
    const rep = runNeuralEngine("TEST", digits, {});
    expect(rep.results.some((x) => x.status === "VALIDATED")).toBe(false);
  });

  it("logistic regression learns a simple relation", () => {
    const r = rng(1);
    const X: number[][] = [], y: number[] = [];
    for (let i = 0; i < 2000; i++) {
      const x = r() * 2 - 1;
      X.push([1, x]);
      y.push(r() < 1 / (1 + Math.exp(-3 * x)) ? 1 : 0);
    }
    const w = fitLogistic(X, y, 0.01);
    expect(w[1]).toBeGreaterThan(2);
    expect(predict(w, [1, 1])).toBeGreaterThan(0.85);
  });
});
