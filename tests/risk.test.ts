import { describe, expect, it } from "vitest";
import { applyResult, DEFAULT_RISK, evaluateRisk, remainingLossBudget, type RiskContext, type RiskSessionState } from "@/lib/shared/risk";

const fresh: RiskSessionState = { wins: 0, losses: 0, consecutiveLosses: 0, grossProfit: 0, grossLoss: 0, halted: false, haltReason: null };
const ctx = (over: Partial<RiskContext> = {}): RiskContext => ({
  settings: { ...DEFAULT_RISK, maxOpenContracts: 3, maxOpenExposure: 100, maxSessionLoss: 100 },
  session: fresh,
  open: [],
  balance: 1000,
  realTradingAllowed: false,
  connected: true,
  recent: [],
  now: 1_000_000,
  ...over,
});
const intent = { stake: 1, fingerprint: "a", accountType: "demo" as const };

describe("NEXORA Risk Shield", () => {
  it("allows a normal demo trade", () => {
    expect(evaluateRisk(ctx(), intent).ok).toBe(true);
  });

  it("halts after three lost contracts and never resets on its own", () => {
    let s = fresh;
    for (let i = 0; i < 3; i++) s = applyResult(ctx().settings, s, -1);
    expect(s.halted).toBe(true);
    expect(s.losses).toBe(3);
    // Una ganancia posterior (contrato que estaba abierto) no reactiva la sesión
    s = applyResult(ctx().settings, s, 0.9);
    expect(s.halted).toBe(true);
    const d = evaluateRisk(ctx({ session: s }), intent);
    expect(d.ok).toBe(false);
    expect(d.code).toBe("HALTED");
  });

  it("blocks new entries when pending results could exceed the loss limit", () => {
    const s = { ...fresh, losses: 2, consecutiveLosses: 0 };
    const d = evaluateRisk(ctx({ session: s, open: [{ stake: 1 }] }), intent);
    expect(d.code).toBe("PENDING_COULD_EXCEED");
  });

  it("blocks when potential loss exceeds the money limit", () => {
    const c = ctx();
    c.settings.maxSessionLoss = 3;
    const d = evaluateRisk({ ...c, session: { ...fresh, grossLoss: 2.5 } }, intent);
    expect(d.ok).toBe(false);
  });

  it("enforces max stake, exposure, concurrency and duplicates", () => {
    expect(evaluateRisk(ctx(), { ...intent, stake: 50 }).code).toBe("MAX_STAKE");
    expect(evaluateRisk(ctx({ open: [{ stake: 1 }, { stake: 1 }, { stake: 1 }] }), intent).code).toBe("MAX_OPEN");
    expect(evaluateRisk(ctx({ recent: [{ fingerprint: "a", at: 999_000 }] }), intent).code).toBe("DUPLICATE");
    expect(evaluateRisk(ctx({ recent: [{ fingerprint: "a", at: 900_000 }] }), intent).ok).toBe(true);
  });

  it("separates demo and real and pauses when disconnected", () => {
    expect(evaluateRisk(ctx(), { ...intent, accountType: "real" }).code).toBe("REAL_DISABLED");
    expect(evaluateRisk(ctx({ realTradingAllowed: true }), { ...intent, accountType: "real" }).ok).toBe(true);
    expect(evaluateRisk(ctx({ connected: false }), intent).code).toBe("DISCONNECTED");
  });

  it("checks balance and profit target", () => {
    expect(evaluateRisk(ctx({ balance: 0.5 }), intent).code).toBe("INSUFFICIENT_BALANCE");
    const c = ctx();
    c.settings.profitTarget = 5;
    expect(evaluateRisk({ ...c, session: { ...fresh, grossProfit: 6 } }, intent).code).toBe("PROFIT_TARGET");
  });

  it("reports remaining budget", () => {
    expect(remainingLossBudget(DEFAULT_RISK, { ...fresh, losses: 1, grossLoss: 4 })).toEqual({ losses: 2, money: 6 });
  });
});
