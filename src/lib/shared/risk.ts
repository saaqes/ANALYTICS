/**
 * NEXORA Risk Shield — reglas puras. El backend las aplica antes de CADA compra,
 * con independencia de quién la origine (botón, voz, IA o modo automático).
 */

export interface RiskSettings {
  maxLossesPerSession: number;
  maxConsecutiveLosses: number;
  maxSessionLoss: number;
  profitTarget: number | null;
  maxStake: number;
  maxOpenExposure: number;
  maxOpenContracts: number;
  duplicateWindowMs: number;
}

export const DEFAULT_RISK: RiskSettings = {
  maxLossesPerSession: 3,
  maxConsecutiveLosses: 3,
  maxSessionLoss: 10,
  profitTarget: null,
  maxStake: 5,
  maxOpenExposure: 10,
  maxOpenContracts: 1,
  duplicateWindowMs: 3000,
};

export interface RiskSessionState {
  wins: number;
  losses: number;
  consecutiveLosses: number;
  grossProfit: number;
  grossLoss: number;
  halted: boolean;
  haltReason: string | null;
}

export interface OpenPosition {
  stake: number;
}

export interface TradeIntent {
  stake: number;
  fingerprint: string;
  accountType: "demo" | "real";
}

export interface RiskContext {
  settings: RiskSettings;
  session: RiskSessionState;
  open: OpenPosition[];
  balance: number | null;
  realTradingAllowed: boolean;
  connected: boolean;
  /** Huellas de solicitudes recientes con su marca de tiempo */
  recent: { fingerprint: string; at: number }[];
  now: number;
}

export type RiskCode =
  | "HALTED" | "MAX_LOSSES" | "MAX_CONSECUTIVE" | "MAX_SESSION_LOSS" | "PROFIT_TARGET"
  | "MAX_STAKE" | "MAX_EXPOSURE" | "MAX_OPEN" | "PENDING_COULD_EXCEED" | "DUPLICATE"
  | "INSUFFICIENT_BALANCE" | "REAL_DISABLED" | "DISCONNECTED" | "INVALID_STAKE";

export interface RiskDecision {
  ok: boolean;
  code?: RiskCode;
  reason?: string;
  /** Si la regla debe detener la sesión hasta que el usuario la reinicie. */
  halt?: boolean;
}

export function netResult(s: RiskSessionState): number {
  return s.grossProfit - s.grossLoss;
}

export function evaluateRisk(ctx: RiskContext, intent: TradeIntent): RiskDecision {
  const { settings: st, session: s } = ctx;
  const openStake = ctx.open.reduce((a, p) => a + p.stake, 0);
  const net = netResult(s);
  const lossSoFar = Math.max(0, -net);

  if (!(intent.stake > 0) || !Number.isFinite(intent.stake)) return { ok: false, code: "INVALID_STAKE", reason: "Importe inválido" };
  if (!ctx.connected) return { ok: false, code: "DISCONNECTED", reason: "Sin conexión con Deriv: operaciones en pausa" };
  if (intent.accountType === "real" && !ctx.realTradingAllowed)
    return { ok: false, code: "REAL_DISABLED", reason: "La operativa con cuenta real está desactivada. Actívala en Ajustes." };
  if (s.halted) return { ok: false, code: "HALTED", reason: s.haltReason ?? "Sesión detenida por el Risk Shield" };
  if (s.losses >= st.maxLossesPerSession)
    return { ok: false, code: "MAX_LOSSES", reason: `Límite de ${st.maxLossesPerSession} operaciones perdidas alcanzado`, halt: true };
  if (s.consecutiveLosses >= st.maxConsecutiveLosses)
    return { ok: false, code: "MAX_CONSECUTIVE", reason: `Límite de ${st.maxConsecutiveLosses} pérdidas consecutivas alcanzado`, halt: true };
  if (lossSoFar >= st.maxSessionLoss)
    return { ok: false, code: "MAX_SESSION_LOSS", reason: `Límite de pérdida de la sesión (${st.maxSessionLoss}) alcanzado`, halt: true };
  if (st.profitTarget != null && net >= st.profitTarget)
    return { ok: false, code: "PROFIT_TARGET", reason: `Objetivo de ganancia (${st.profitTarget}) alcanzado`, halt: true };
  if (intent.stake > st.maxStake) return { ok: false, code: "MAX_STAKE", reason: `El importe supera el máximo por contrato (${st.maxStake})` };
  if (ctx.open.length >= st.maxOpenContracts)
    return { ok: false, code: "MAX_OPEN", reason: `Máximo de ${st.maxOpenContracts} contrato(s) abierto(s) simultáneo(s)` };
  if (openStake + intent.stake > st.maxOpenExposure)
    return { ok: false, code: "MAX_EXPOSURE", reason: `La exposición abierta superaría ${st.maxOpenExposure}` };
  // Escenario pesimista: todos los contratos abiertos y el nuevo se pierden.
  if (s.losses + ctx.open.length + 1 > st.maxLossesPerSession)
    return { ok: false, code: "PENDING_COULD_EXCEED", reason: "Los resultados pendientes podrían superar el límite de operaciones perdidas" };
  if (s.consecutiveLosses + ctx.open.length + 1 > st.maxConsecutiveLosses)
    return { ok: false, code: "PENDING_COULD_EXCEED", reason: "Los resultados pendientes podrían superar el límite de pérdidas consecutivas" };
  if (lossSoFar + openStake + intent.stake > st.maxSessionLoss + 1e-9)
    return { ok: false, code: "PENDING_COULD_EXCEED", reason: "La pérdida potencial superaría el límite monetario de la sesión" };
  if (ctx.recent.some((r) => r.fingerprint === intent.fingerprint && ctx.now - r.at < st.duplicateWindowMs))
    return { ok: false, code: "DUPLICATE", reason: "Operación duplicada bloqueada" };
  if (ctx.balance != null && intent.stake > ctx.balance) return { ok: false, code: "INSUFFICIENT_BALANCE", reason: "Saldo insuficiente" };
  return { ok: true };
}

/** Aplica el resultado liquidado de un contrato y devuelve el nuevo estado (puede detener la sesión). */
export function applyResult(st: RiskSettings, s: RiskSessionState, profit: number): RiskSessionState {
  const won = profit > 0;
  const next: RiskSessionState = {
    ...s,
    wins: s.wins + (won ? 1 : 0),
    losses: s.losses + (won ? 0 : 1),
    consecutiveLosses: won ? 0 : s.consecutiveLosses + 1,
    grossProfit: s.grossProfit + (profit > 0 ? profit : 0),
    grossLoss: s.grossLoss + (profit < 0 ? -profit : 0),
  };
  if (!next.halted) {
    const net = netResult(next);
    if (next.losses >= st.maxLossesPerSession) Object.assign(next, { halted: true, haltReason: `Límite de ${st.maxLossesPerSession} operaciones perdidas alcanzado` });
    else if (next.consecutiveLosses >= st.maxConsecutiveLosses) Object.assign(next, { halted: true, haltReason: `Límite de ${st.maxConsecutiveLosses} pérdidas consecutivas alcanzado` });
    else if (-net >= st.maxSessionLoss) Object.assign(next, { halted: true, haltReason: "Límite de pérdida de la sesión alcanzado" });
    else if (st.profitTarget != null && net >= st.profitTarget) Object.assign(next, { halted: true, haltReason: "Objetivo de ganancia alcanzado" });
  }
  return next;
}

export function remainingLossBudget(st: RiskSettings, s: RiskSessionState): { losses: number; money: number } {
  return {
    losses: Math.max(0, st.maxLossesPerSession - s.losses),
    money: Math.max(0, st.maxSessionLoss - Math.max(0, -netResult(s))),
  };
}
