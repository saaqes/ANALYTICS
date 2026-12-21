import type pg from "pg";
import { one, query, tx } from "../db";
import { applyResult, DEFAULT_RISK, type RiskSessionState, type RiskSettings } from "../../shared/risk";
import { audit } from "../audit";

interface SettingsRow {
  max_losses_per_session: number;
  max_consecutive_losses: number;
  max_session_loss: string;
  profit_target: string | null;
  max_stake: string;
  max_open_exposure: string;
  max_open_contracts: number;
  duplicate_window_ms: number;
}

export interface RiskSessionRow {
  id: string;
  user_id: string;
  account_id: string;
  started_at: Date;
  wins: number;
  losses: number;
  consecutive_losses: number;
  gross_profit: string;
  gross_loss: string;
  halted: boolean;
  halt_reason: string | null;
}

function toSettings(r: SettingsRow): RiskSettings {
  return {
    maxLossesPerSession: r.max_losses_per_session,
    maxConsecutiveLosses: r.max_consecutive_losses,
    maxSessionLoss: Number(r.max_session_loss),
    profitTarget: r.profit_target == null ? null : Number(r.profit_target),
    maxStake: Number(r.max_stake),
    maxOpenExposure: Number(r.max_open_exposure),
    maxOpenContracts: r.max_open_contracts,
    duplicateWindowMs: r.duplicate_window_ms,
  };
}

export function toState(r: RiskSessionRow): RiskSessionState {
  return {
    wins: r.wins,
    losses: r.losses,
    consecutiveLosses: r.consecutive_losses,
    grossProfit: Number(r.gross_profit),
    grossLoss: Number(r.gross_loss),
    halted: r.halted,
    haltReason: r.halt_reason,
  };
}

export async function getRiskSettings(userId: string): Promise<RiskSettings> {
  const r = await one<SettingsRow>(`SELECT * FROM risk_settings WHERE user_id = $1`, [userId]);
  if (r) return toSettings(r);
  await query(`INSERT INTO risk_settings (user_id) VALUES ($1) ON CONFLICT DO NOTHING`, [userId]);
  return { ...DEFAULT_RISK };
}

export async function updateRiskSettings(userId: string, s: RiskSettings): Promise<RiskSettings> {
  await query(
    `INSERT INTO risk_settings (user_id, max_losses_per_session, max_consecutive_losses, max_session_loss, profit_target,
       max_stake, max_open_exposure, max_open_contracts, duplicate_window_ms, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, now())
     ON CONFLICT (user_id) DO UPDATE SET
       max_losses_per_session = EXCLUDED.max_losses_per_session,
       max_consecutive_losses = EXCLUDED.max_consecutive_losses,
       max_session_loss = EXCLUDED.max_session_loss,
       profit_target = EXCLUDED.profit_target,
       max_stake = EXCLUDED.max_stake,
       max_open_exposure = EXCLUDED.max_open_exposure,
       max_open_contracts = EXCLUDED.max_open_contracts,
       duplicate_window_ms = EXCLUDED.duplicate_window_ms,
       updated_at = now()`,
    [userId, s.maxLossesPerSession, s.maxConsecutiveLosses, s.maxSessionLoss, s.profitTarget, s.maxStake, s.maxOpenExposure, s.maxOpenContracts, s.duplicateWindowMs],
  );
  await audit(userId, "risk.settings.update", { ...s });
  return s;
}

export async function getActiveRiskSession(userId: string, accountId: string, client?: pg.PoolClient): Promise<RiskSessionRow> {
  const q = client ? (t: string, p: unknown[]) => client.query<RiskSessionRow>(t, p).then((r) => r.rows) : (t: string, p: unknown[]) => query<RiskSessionRow>(t, p);
  const rows = await q(`SELECT * FROM risk_sessions WHERE user_id = $1 AND account_id = $2 AND ended_at IS NULL`, [userId, accountId]);
  if (rows[0]) return rows[0];
  const created = await q(
    `INSERT INTO risk_sessions (user_id, account_id) VALUES ($1, $2)
     ON CONFLICT (user_id, account_id) WHERE ended_at IS NULL DO UPDATE SET user_id = EXCLUDED.user_id
     RETURNING *`,
    [userId, accountId],
  );
  return created[0]!;
}

/** Registra el resultado liquidado de un contrato en la sesión de riesgo (transaccional). */
export async function recordSettlement(userId: string, riskSessionId: string, profit: number): Promise<RiskSessionRow> {
  const settings = await getRiskSettings(userId);
  return tx(async (c) => {
    const r = await c.query<RiskSessionRow>(`SELECT * FROM risk_sessions WHERE id = $1 FOR UPDATE`, [riskSessionId]);
    const row = r.rows[0];
    if (!row) throw new Error("Sesión de riesgo no encontrada");
    const next = applyResult(settings, toState(row), profit);
    const upd = await c.query<RiskSessionRow>(
      `UPDATE risk_sessions SET wins=$2, losses=$3, consecutive_losses=$4, gross_profit=$5, gross_loss=$6,
         halted=$7, halt_reason=$8, halted_at = CASE WHEN $7 AND NOT halted THEN now() ELSE halted_at END
       WHERE id = $1 RETURNING *`,
      [riskSessionId, next.wins, next.losses, next.consecutiveLosses, next.grossProfit, next.grossLoss, next.halted, next.haltReason],
    );
    if (next.halted && !row.halted) await audit(userId, "risk.halt", { reason: next.haltReason, riskSessionId });
    return upd.rows[0]!;
  });
}

export async function haltSession(userId: string, accountId: string, reason: string): Promise<void> {
  const s = await getActiveRiskSession(userId, accountId);
  await query(`UPDATE risk_sessions SET halted = true, halt_reason = $2, halted_at = now() WHERE id = $1 AND NOT halted`, [s.id, reason]);
  await audit(userId, "risk.halt", { reason, accountId });
}

/** Solo por decisión explícita del usuario: cierra la sesión y abre una nueva con contadores a cero. */
export async function resetRiskSession(userId: string, accountId: string, ip?: string | null): Promise<RiskSessionRow> {
  await query(`UPDATE risk_sessions SET ended_at = now() WHERE user_id = $1 AND account_id = $2 AND ended_at IS NULL`, [userId, accountId]);
  await audit(userId, "risk.session.reset", { accountId }, ip);
  return getActiveRiskSession(userId, accountId);
}
