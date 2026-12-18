import { one, query } from "../db";
import { env } from "../env";
import { audit } from "../audit";
import { hub } from "../realtime/hub";
import { KeyedMutex, singleton } from "../singleton";
import { market } from "../deriv/market";
import { sessions } from "../deriv/session";
import { DerivApiError } from "../deriv/connection";
import { getActiveRiskSession, getRiskSettings, haltSession, toState } from "../risk/service";
import { evaluateRisk } from "../../shared/risk";
import {
  availableKinds, breakEvenProbability, buildProposal, theoreticalProbability, TRADE_KINDS,
  validateTradeParams, type TradeParams,
} from "../../shared/contracts";

export class TradeError extends Error {
  readonly name = "TradeError";
  constructor(public code: string, message: string) {
    super(message);
  }
}

export interface Quote {
  proposalId: string;
  askPrice: number;
  payout: number;
  potentialProfit: number;
  maxLoss: number;
  breakEven: number | null;
  theoretical: number | null;
  longcode: string;
  spot: number;
  currency: string;
  accountType: "demo" | "real";
  accountId: string;
  derivType: string;
}

const mutex = () => singleton("tradeMutex", () => new KeyedMutex());
const recent = () => singleton("recentTrades", () => new Map<string, { fingerprint: string; at: number }[]>());

async function resolveKind(p: TradeParams) {
  const entries = await market().contractsFor(p.symbol);
  const kinds = availableKinds(entries);
  const avail = kinds.find((k) => k.kind === p.kind);
  if (!avail) throw new TradeError("NotAvailable", `${TRADE_KINDS[p.kind].label} no está disponible para ${p.symbol}`);
  const err = validateTradeParams(p, avail);
  if (err) throw new TradeError("InvalidParams", err);
  return avail;
}

/** Cotización real de Deriv (proposal). No compra nada. */
export async function quote(userId: string, input: Omit<TradeParams, "currency">): Promise<Quote> {
  const s = await sessions().connected(userId);
  const acc = s.activeAccount!;
  const p: TradeParams = { ...input, currency: acc.currency };
  const avail = await resolveKind(p);
  const res = await s.conn!.send<any>(buildProposal(p, avail.derivType));
  const pr = res.proposal;
  return {
    proposalId: pr.id,
    askPrice: pr.ask_price,
    payout: pr.payout,
    potentialProfit: Math.round((pr.payout - pr.ask_price) * 100) / 100,
    maxLoss: pr.ask_price,
    breakEven: breakEvenProbability(pr.ask_price, pr.payout),
    theoretical: theoreticalProbability(p.kind, p.digit),
    longcode: pr.longcode,
    spot: pr.spot,
    currency: acc.currency,
    accountType: acc.account_type,
    accountId: acc.account_id,
    derivType: avail.derivType,
  };
}

/**
 * Ratio pago/importe de una cotización real. Con cuenta conectada usa su moneda;
 * si no, la conexión pública de Deriv (que también admite `proposal`) en USD.
 */
export async function payoutRatio(userId: string | null, input: Omit<TradeParams, "currency">): Promise<number> {
  const s = userId ? await sessions().get(userId) : null;
  if (s && !s.expired) {
    const q = await quote(userId!, input);
    return q.payout / q.askPrice;
  }
  const p: TradeParams = { ...input, currency: "USD" };
  const avail = await resolveKind(p);
  await market().ready();
  const res = await market().conn.send<any>(buildProposal(p, avail.derivType));
  return res.proposal.payout / res.proposal.ask_price;
}

export interface ExecuteInput {
  params: Omit<TradeParams, "currency">;
  method: "manual" | "voice" | "auto";
  idempotencyKey: string;
  autoRunId?: string | null;
  /** La cuenta que el usuario vio al confirmar: si cambió, la compra se rechaza. */
  expectedAccountId?: string;
  ip?: string | null;
}

/**
 * Ejecuta UN contrato: validación → Risk Shield → registro pendiente → proposal → buy.
 * Si Deriv no confirma la compra, la operación queda pendiente y la sesión se detiene.
 */
export async function execute(userId: string, input: ExecuteInput) {
  return mutex().run(userId, async () => {
    const existing = await one<any>(`SELECT * FROM trades WHERE user_id=$1 AND idempotency_key=$2`, [userId, input.idempotencyKey]);
    if (existing) return { trade: existing, duplicate: true };

    const s = await sessions().connected(userId);
    const acc = s.activeAccount!;
    if (input.expectedAccountId && input.expectedAccountId !== acc.account_id)
      throw new TradeError("AccountChanged", "La cuenta activa cambió desde la confirmación. Vuelve a confirmar.");
    const params: TradeParams = { ...input.params, currency: acc.currency };
    const avail = await resolveKind(params);

    const settings = await getRiskSettings(userId);
    const rs = await getActiveRiskSession(userId, acc.account_id);
    const openRows = await query<{ stake: string }>(
      `SELECT stake FROM trades WHERE user_id=$1 AND account_id=$2 AND status IN ('pending','open')`, [userId, acc.account_id]);
    const tracked = [...s.open.values()].filter((o) => !o.tradeId);
    const us = await one<{ real_trading_enabled: boolean }>(`SELECT real_trading_enabled FROM user_settings WHERE user_id=$1`, [userId]);
    const fingerprint = JSON.stringify([params.symbol, params.kind, params.stake, params.digit ?? null, params.barrier ?? null, params.duration, params.durationUnit]);
    const rec = recent().get(userId) ?? [];
    const decision = evaluateRisk(
      {
        settings,
        session: toState(rs),
        open: [...openRows.map((r) => ({ stake: Number(r.stake) })), ...tracked.map((t) => ({ stake: t.stake }))],
        balance: s.balance,
        realTradingAllowed: env().ALLOW_REAL_TRADING === "true" && Boolean(us?.real_trading_enabled),
        connected: s.conn?.state === "open",
        recent: rec,
        now: Date.now(),
      },
      { stake: params.stake, fingerprint, accountType: acc.account_type },
    );
    if (!decision.ok) {
      if (decision.halt) await haltSession(userId, acc.account_id, decision.reason!);
      await audit(userId, "trade.blocked", { code: decision.code, reason: decision.reason, method: input.method, params }, input.ip);
      throw new TradeError(decision.code!, decision.reason!);
    }
    rec.push({ fingerprint, at: Date.now() });
    recent().set(userId, rec.filter((r) => Date.now() - r.at < 60_000));

    const trade = await one<any>(
      `INSERT INTO trades (user_id, account_id, account_type, idempotency_key, method, auto_run_id, risk_session_id, symbol,
         contract_type, stake, currency, duration, duration_unit, barrier, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'pending') RETURNING *`,
      [userId, acc.account_id, acc.account_type, input.idempotencyKey, input.method, input.autoRunId ?? null, rs.id, params.symbol,
       avail.derivType, params.stake, acc.currency, params.duration, params.durationUnit,
       params.digit != null ? String(params.digit) : params.barrier ?? null],
    );

    let proposal: any;
    try {
      proposal = (await s.conn!.send<any>(buildProposal(params, avail.derivType))).proposal;
    } catch (e) {
      const msg = (e as Error).message;
      await query(`UPDATE trades SET status='failed', error_message=$2 WHERE id=$1`, [trade.id, msg]);
      throw new TradeError((e as DerivApiError).code ?? "ProposalError", msg);
    }

    try {
      const res = await s.conn!.send<any>({ buy: proposal.id, price: proposal.ask_price }, 30_000);
      const b = res.buy;
      const row = await one<any>(
        `UPDATE trades SET status='open', contract_id=$2, buy_transaction_id=$3, buy_price=$4, payout=$5,
           purchase_time=to_timestamp($6), longcode=$7 WHERE id=$1 RETURNING *`,
        [trade.id, b.contract_id, b.transaction_id, b.buy_price, b.payout, b.purchase_time, b.longcode],
      );
      await audit(userId, "trade.buy", { tradeId: trade.id, contractId: b.contract_id, method: input.method, accountType: acc.account_type, stake: b.buy_price }, input.ip);
      hub().send(userId, { type: "trade", trade: row });
      s.track(b.contract_id, trade.id, Number(b.buy_price), params.symbol, avail.derivType).catch((e) =>
        hub().send(userId, { type: "error", message: `Seguimiento del contrato: ${(e as Error).message}` }));
      return { trade: row, duplicate: false };
    } catch (e) {
      const err = e as DerivApiError;
      const unknownOutcome = err.code === "Disconnected" || err.code === "Timeout" || err.code === "NotConnected";
      if (unknownOutcome) {
        // No se puede confirmar: se detienen nuevas entradas hasta conciliar con Deriv.
        await query(`UPDATE trades SET error_message=$2 WHERE id=$1`, [trade.id, "Compra enviada sin confirmación de Deriv; conciliando"]);
        await haltSession(userId, acc.account_id, "Compra sin confirmar por desconexión. Revisa el historial antes de reanudar.");
        await audit(userId, "trade.unconfirmed", { tradeId: trade.id, code: err.code }, input.ip);
      } else {
        await query(`UPDATE trades SET status='failed', error_message=$2 WHERE id=$1`, [trade.id, err.message]);
        await audit(userId, "trade.rejected", { tradeId: trade.id, code: err.code, message: err.message }, input.ip);
      }
      throw new TradeError(err.code ?? "BuyError", err.message);
    }
  });
}
