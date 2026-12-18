import { z } from "zod";
import { authed } from "@/lib/server/http";
import { sessions } from "@/lib/server/deriv/session";
import { getActiveRiskSession, getRiskSettings, toState, updateRiskSettings } from "@/lib/server/risk/service";
import { remainingLossBudget } from "@/lib/shared/risk";

export const GET = authed({ name: "risk", limit: 120 }, async ({ user }) => {
  const settings = await getRiskSettings(user.id);
  const s = await sessions().get(user.id);
  if (!s?.activeAccount) return { settings, session: null };
  const rs = await getActiveRiskSession(user.id, s.activeAccount.account_id);
  const st = toState(rs);
  return { settings, session: { id: rs.id, startedAt: rs.started_at, ...st }, remaining: remainingLossBudget(settings, st) };
});

const schema = z.object({
  maxLossesPerSession: z.number().int().min(1).max(100),
  maxConsecutiveLosses: z.number().int().min(1).max(100),
  maxSessionLoss: z.number().positive().max(1_000_000),
  profitTarget: z.number().positive().max(1_000_000).nullable(),
  maxStake: z.number().positive().max(100_000),
  maxOpenExposure: z.number().positive().max(1_000_000),
  maxOpenContracts: z.number().int().min(1).max(50),
  duplicateWindowMs: z.number().int().min(0).max(60_000),
});

export const PUT = authed({ name: "risk.update", limit: 20, schema }, async ({ user, body }) => ({
  settings: await updateRiskSettings(user.id, body),
}));
