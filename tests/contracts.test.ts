import { describe, expect, it } from "vitest";
import { availableKinds, breakEvenProbability, buildProposal, parseDuration, theoreticalProbability, validateTradeParams, digitWins } from "@/lib/shared/contracts";

const sample = [
  { contract_type: "DIGITMATCH", contract_category: "digits", barriers: 1, min_contract_duration: "1t", max_contract_duration: "10t", expiry_type: "tick" },
  { contract_type: "DIGITDIFF", contract_category: "digits", barriers: 1, min_contract_duration: "1t", max_contract_duration: "10t", expiry_type: "tick" },
  { contract_type: "DIGITEVEN", contract_category: "digits", barriers: 0, min_contract_duration: "1t", max_contract_duration: "10t", expiry_type: "tick" },
  { contract_type: "CALL", contract_category: "callput", barriers: 0, min_contract_duration: "1t", max_contract_duration: "10t", expiry_type: "tick" },
  { contract_type: "CALL", contract_category: "callput", barriers: 0, min_contract_duration: "15s", max_contract_duration: "1d", expiry_type: "intraday" },
  { contract_type: "HIGHER", contract_category: "higherlower", barriers: 1, barrier: "+0.37", min_contract_duration: "5t", max_contract_duration: "10t", expiry_type: "tick" },
  { contract_type: "ONETOUCH", contract_category: "touchnotouch", barriers: 1, barrier: "+1.20", min_contract_duration: "5t", max_contract_duration: "10t", expiry_type: "tick" },
];

describe("contracts", () => {
  it("only exposes kinds available for the market", () => {
    const kinds = availableKinds(sample).map((k) => k.kind);
    expect(kinds).toEqual(expect.arrayContaining(["MATCHES", "DIFFERS", "EVEN", "RISE", "HIGHER", "TOUCH"]));
    expect(kinds).not.toContain("ODD");
    expect(kinds).not.toContain("FALL");
    expect(kinds).not.toContain("NOTOUCH");
  });

  it("merges duration units across tick and intraday", () => {
    const rise = availableKinds(sample).find((k) => k.kind === "RISE")!;
    expect(rise.units).toEqual(expect.arrayContaining(["t", "s", "m", "h", "d"]));
    expect(rise.minDuration).toEqual({ value: 1, unit: "t" });
    const higher = availableKinds(sample).find((k) => k.kind === "HIGHER")!;
    expect(higher.derivType).toBe("HIGHER");
    expect(higher.defaultBarrier).toBe("+0.37");
  });

  it("builds a valid Deriv proposal", () => {
    const p = buildProposal({ symbol: "R_75", kind: "DIFFERS", stake: 1, currency: "USD", duration: 1, durationUnit: "t", digit: 6 });
    expect(p).toMatchObject({ proposal: 1, contract_type: "DIGITDIFF", underlying_symbol: "R_75", barrier: "6", basis: "stake", amount: 1 });
  });

  it("validates parameters", () => {
    expect(validateTradeParams({ symbol: "R_75", kind: "OVER", stake: 1, currency: "USD", duration: 1, durationUnit: "t", digit: 9 })).toMatch(/entre 0 y 8/);
    expect(validateTradeParams({ symbol: "R_75", kind: "MATCHES", stake: 1, currency: "USD", duration: 1, durationUnit: "t" })).toMatch(/dígito/);
    expect(validateTradeParams({ symbol: "R_75", kind: "EVEN", stake: 0, currency: "USD", duration: 1, durationUnit: "t" })).toMatch(/importe/);
    const avail = availableKinds(sample).find((k) => k.kind === "EVEN")!;
    expect(validateTradeParams({ symbol: "R_75", kind: "EVEN", stake: 1, currency: "USD", duration: 20, durationUnit: "t" }, avail)).toMatch(/máxima/);
  });

  it("probabilities", () => {
    expect(theoreticalProbability("OVER", 4)).toBeCloseTo(0.5);
    expect(theoreticalProbability("UNDER", 3)).toBeCloseTo(0.3);
    expect(breakEvenProbability(1, 1.95)).toBeCloseTo(0.5128, 3);
    expect(digitWins("DIFFERS", 6, 6)).toBe(false);
    expect(parseDuration("15s")).toEqual({ value: 15, unit: "s" });
  });
});
