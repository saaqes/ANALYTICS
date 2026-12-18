/**
 * Funciones autorizadas que el asistente puede invocar. El modelo NUNCA ejecuta compras ni cambios
 * de configuración: solo crea "acciones pendientes" que el usuario confirma explícitamente y que el
 * servidor valida (Risk Shield incluido) al ejecutarlas.
 */
import { randomUUID } from "node:crypto";
import { one, query } from "../db";
import { market } from "../deriv/market";
import { sessions } from "../deriv/session";
import { quote, execute } from "../trading/service";
import { autoEngine } from "../auto/engine";
import { getActiveRiskSession, getRiskSettings, haltSession, toState, updateRiskSettings } from "../risk/service";
import { analyzeDigits, decimalsFromPip, lastDigit } from "../../analysis/digits";
import { runNeuralEngine, STATUS_LABEL } from "../../analysis/neural";
import { matchSymbol } from "../../shared/intent";
import { ALL_KINDS, TRADE_KINDS, type TradeKind } from "../../shared/contracts";
import { remainingLossBudget, type RiskSettings } from "../../shared/risk";
import { audit } from "../audit";

export interface PendingAction {
  id: string;
  kind: "trade" | "switch_account" | "risk_settings";
  payload: any;
  summary: string;
}

export async function resolveSymbol(q: string) {
  const symbols = await market().activeSymbols();
  return matchSymbol(q, symbols);
}

async function createPending(userId: string, kind: PendingAction["kind"], payload: unknown, summary: string): Promise<PendingAction> {
  // Una sola acción pendiente por usuario: la nueva sustituye a la anterior.
  await query(`UPDATE pending_actions SET consumed_at=now() WHERE user_id=$1 AND consumed_at IS NULL`, [userId]);
  const row = await one<{ id: string }>(
    `INSERT INTO pending_actions (user_id, kind, payload, expires_at) VALUES ($1,$2,$3, now() + interval '60 seconds') RETURNING id`,
    [userId, kind, JSON.stringify({ ...(payload as object), summary })],
  );
  return { id: row!.id, kind, payload, summary };
}

export async function latestPending(userId: string): Promise<PendingAction | null> {
  const r = await one<{ id: string; kind: PendingAction["kind"]; payload: any }>(
    `SELECT id, kind, payload FROM pending_actions WHERE user_id=$1 AND consumed_at IS NULL AND expires_at > now() ORDER BY created_at DESC LIMIT 1`,
    [userId],
  );
  return r ? { id: r.id, kind: r.kind, payload: r.payload, summary: r.payload.summary } : null;
}

export async function consumePending(userId: string, id: string): Promise<boolean> {
  const r = await one(`UPDATE pending_actions SET consumed_at=now() WHERE id=$1 AND user_id=$2 AND consumed_at IS NULL AND expires_at > now() RETURNING id`, [id, userId]);
  return Boolean(r);
}

export async function cancelPending(userId: string) {
  await query(`UPDATE pending_actions SET consumed_at=now() WHERE user_id=$1 AND consumed_at IS NULL`, [userId]);
}

/** Ejecuta una acción ya confirmada por el usuario (siempre a través de las funciones del backend). */
export async function runConfirmed(userId: string, p: PendingAction, method: "manual" | "voice", ip?: string | null): Promise<string> {
  if (p.kind === "trade") {
    const { trade } = await execute(userId, {
      params: p.payload.params,
      method,
      idempotencyKey: `assistant:${p.id}`,
      expectedAccountId: p.payload.accountId,
      ip,
    });
    return `Contrato ejecutado (ID ${trade.contract_id}). Esperando el resultado.`;
  }
  if (p.kind === "switch_account") {
    const s = await sessions().connected(userId);
    await autoEngine().stop(userId, "Cambio de cuenta");
    await s.activate(p.payload.accountId);
    await audit(userId, "deriv.account.switch", { accountId: p.payload.accountId, via: "assistant" }, ip);
    return `Cuenta cambiada a ${p.payload.accountType === "real" ? "REAL" : "demo"} ${p.payload.accountId}.`;
  }
  if (p.kind === "risk_settings") {
    await updateRiskSettings(userId, p.payload.settings as RiskSettings);
    return "Límites del Risk Shield actualizados.";
  }
  return "Acción desconocida";
}

export interface ToolResult {
  content: unknown;
  pending?: PendingAction;
}

export const TOOL_DEFS = [
  { name: "get_balance", description: "Saldo actual y cuenta activa", parameters: { type: "object", properties: {} } },
  { name: "list_accounts", description: "Cuentas de Deriv conectadas (demo y real)", parameters: { type: "object", properties: {} } },
  {
    name: "switch_account", description: "Prepara el cambio de cuenta. Requiere confirmación del usuario.",
    parameters: { type: "object", properties: { account_type: { type: "string", enum: ["demo", "real"] }, account_id: { type: "string" } } },
  },
  {
    name: "analyze_market", description: "Estadística de dígitos y Neural Engine de un mercado (p. ej. 'Volatility 75')",
    parameters: { type: "object", properties: { market: { type: "string" }, ticks: { type: "integer", enum: [100, 500, 1000] } }, required: ["market"] },
  },
  {
    name: "propose_trade",
    description: "Cotiza UN contrato con Deriv y lo deja pendiente de confirmación explícita del usuario. No compra.",
    parameters: {
      type: "object",
      properties: {
        market: { type: "string" },
        kind: { type: "string", enum: ALL_KINDS },
        stake: { type: "number" },
        duration: { type: "integer" },
        duration_unit: { type: "string", enum: ["t", "s", "m", "h", "d"] },
        digit: { type: "integer", minimum: 0, maximum: 9 },
        barrier: { type: "string" },
      },
      required: ["market", "kind", "stake"],
    },
  },
  { name: "today_summary", description: "Ganancia/pérdida de hoy y de la sesión de riesgo", parameters: { type: "object", properties: {} } },
  { name: "get_history", description: "Últimas operaciones registradas", parameters: { type: "object", properties: { limit: { type: "integer", maximum: 20 } } } },
  {
    name: "set_risk_limits", description: "Prepara cambios de límites del Risk Shield. Requiere confirmación.",
    parameters: {
      type: "object",
      properties: {
        max_losses_per_session: { type: "integer", minimum: 1 },
        max_consecutive_losses: { type: "integer", minimum: 1 },
        max_session_loss: { type: "number" },
        max_stake: { type: "number" },
        profit_target: { type: ["number", "null"] },
      },
    },
  },
  { name: "stop_all", description: "Detiene inmediatamente nuevas operaciones y el modo automático", parameters: { type: "object", properties: {} } },
] as const;

export async function callTool(userId: string, name: string, args: any, ip?: string | null): Promise<ToolResult> {
  switch (name) {
    case "get_balance": {
      const s = await sessions().connected(userId);
      return { content: { balance: s.balance, currency: s.activeAccount!.currency, account: s.activeAccount!.account_id, type: s.activeAccount!.account_type } };
    }
    case "list_accounts": {
      const s = await sessions().connected(userId);
      return { content: s.accounts.map((a) => ({ id: a.account_id, type: a.account_type, currency: a.currency, balance: a.balance, active: a.account_id === s.activeAccount?.account_id })) };
    }
    case "switch_account": {
      const s = await sessions().connected(userId);
      if (!s.accounts.length) await s.refreshAccounts();
      const acc = args.account_id ? s.accounts.find((a) => a.account_id === args.account_id) : s.accounts.find((a) => a.account_type === args.account_type && a.status === "active");
      if (!acc) return { content: { error: "No hay una cuenta de ese tipo conectada" } };
      if (acc.account_id === s.activeAccount?.account_id) return { content: { ok: true, message: "Ya es la cuenta activa" } };
      if (acc.account_type === "demo") {
        await autoEngine().stop(userId, "Cambio de cuenta");
        await s.activate(acc.account_id);
        await audit(userId, "deriv.account.switch", { accountId: acc.account_id, via: "assistant" }, ip);
        return { content: { ok: true, message: `Cuenta demo ${acc.account_id} activa` } };
      }
      const pending = await createPending(userId, "switch_account", { accountId: acc.account_id, accountType: acc.account_type },
        `Cambiar a la cuenta REAL ${acc.account_id} (${acc.currency})`);
      return { content: { requires_confirmation: true, summary: pending.summary }, pending };
    }
    case "analyze_market": {
      const sym = await resolveSymbol(String(args.market ?? ""));
      if (!sym) return { content: { error: `No encuentro el mercado "${args.market}"` } };
      const unsub = await market().subscribe(sym.underlying_symbol, () => undefined);
      setTimeout(unsub, 5 * 60_000);
      const ticks = market().buffer(sym.underlying_symbol).slice(-(args.ticks ?? 1000));
      const dec = decimalsFromPip(market().pipSize(sym.underlying_symbol));
      const a = analyzeDigits(ticks, dec);
      const w = a.windows.find((x) => x.size === Math.min(1000, ticks.length >= 1000 ? 1000 : 500)) ?? a.windows[a.windows.length - 1]!;
      const rep = runNeuralEngine(sym.underlying_symbol, ticks.map((t) => lastDigit(t.quote, dec)));
      return {
        content: {
          market: sym.underlying_symbol_name, symbol: sym.underlying_symbol, ticks_analyzed: a.total, last_digit: a.last,
          window: w.n, observed_freq: w.freqs.map((f) => +(f * 100).toFixed(1)), most_frequent: w.most, least_frequent: w.least,
          even_pct: +(w.even * 100).toFixed(1), chi2_p_value: +w.chi2.pValue.toFixed(4), sample_quality: a.sampleQuality,
          anomalies: a.anomalies.map((x) => x.message),
          neural_decision: rep.decision.reason,
          note: "Frecuencias observadas; la probabilidad teórica de cada dígito es 10 %. La ausencia de un dígito no garantiza que aparezca.",
        },
      };
    }
    case "propose_trade": {
      const sym = await resolveSymbol(String(args.market ?? ""));
      if (!sym) return { content: { error: `No encuentro el mercado "${args.market}"` } };
      const kind = String(args.kind).toUpperCase() as TradeKind;
      if (!TRADE_KINDS[kind]) return { content: { error: "Tipo de contrato no válido" } };
      const info = TRADE_KINDS[kind];
      const missing: string[] = [];
      if (!(args.stake > 0)) missing.push("importe");
      if (info.needsDigit && args.digit == null) missing.push("dígito");
      if (info.needsBarrier && !args.barrier) missing.push("barrera");
      if (missing.length) return { content: { missing } };
      const params = {
        symbol: sym.underlying_symbol, kind, stake: Number(args.stake), digit: args.digit, barrier: args.barrier,
        duration: Number(args.duration ?? (info.group === "digits" ? 1 : 5)),
        durationUnit: (args.duration_unit ?? "t") as "t",
      };
      const q = await quote(userId, params);
      const digitTxt = params.digit != null ? ` al ${params.digit}` : "";
      const summary = `${info.label}${digitTxt} en ${sym.underlying_symbol_name}, ${q.askPrice} ${q.currency}, ${params.duration}${params.durationUnit === "t" ? " tick(s)" : params.durationUnit}. Pago potencial ${q.payout} ${q.currency}. Cuenta ${q.accountType === "real" ? "REAL" : "demo"}.`;
      const pending = await createPending(userId, "trade", { params, accountId: q.accountId }, summary);
      return {
        content: {
          requires_confirmation: true, summary, payout: q.payout, stake: q.askPrice, max_loss: q.maxLoss,
          break_even_probability: q.breakEven, theoretical_probability: q.theoretical, account_type: q.accountType,
          instructions: "El usuario debe decir o escribir 'Confirmo' en los próximos 60 segundos.",
        },
        pending,
      };
    }
    case "today_summary": {
      const s = await sessions().connected(userId);
      const acc = s.activeAccount!;
      const t = await one<{ net: string | null; wins: string; losses: string }>(
        `SELECT sum(profit) net, count(*) FILTER (WHERE profit > 0) wins, count(*) FILTER (WHERE profit <= 0) losses
         FROM trades WHERE user_id=$1 AND account_id=$2 AND status IN ('won','lost','sold') AND created_at >= date_trunc('day', now())`,
        [userId, acc.account_id]);
      const rs = await getActiveRiskSession(userId, acc.account_id);
      const st = toState(rs);
      return { content: { today_net: Number(t?.net ?? 0), wins: Number(t?.wins), losses: Number(t?.losses), currency: acc.currency,
        session: st, remaining: remainingLossBudget(await getRiskSettings(userId), st) } };
    }
    case "get_history": {
      const rows = await query(`SELECT contract_id, symbol, contract_type, stake, profit, status, method, created_at FROM trades
        WHERE user_id=$1 ORDER BY created_at DESC LIMIT $2`, [userId, Math.min(20, Number(args.limit ?? 10))]);
      return { content: rows };
    }
    case "set_risk_limits": {
      const cur = await getRiskSettings(userId);
      const next: RiskSettings = {
        ...cur,
        ...(args.max_losses_per_session != null && { maxLossesPerSession: Number(args.max_losses_per_session) }),
        ...(args.max_consecutive_losses != null && { maxConsecutiveLosses: Number(args.max_consecutive_losses) }),
        ...(args.max_session_loss != null && { maxSessionLoss: Number(args.max_session_loss) }),
        ...(args.max_stake != null && { maxStake: Number(args.max_stake) }),
        ...(args.profit_target !== undefined && { profitTarget: args.profit_target == null ? null : Number(args.profit_target) }),
      };
      const changes = Object.entries(next).filter(([k, v]) => (cur as any)[k] !== v).map(([k, v]) => `${k}: ${(cur as any)[k]} → ${v}`);
      if (!changes.length) return { content: { message: "Sin cambios" } };
      const pending = await createPending(userId, "risk_settings", { settings: next }, `Actualizar Risk Shield (${changes.join(", ")})`);
      return { content: { requires_confirmation: true, summary: pending.summary }, pending };
    }
    case "stop_all": {
      await autoEngine().emergency(userId);
      const s = await sessions().get(userId);
      if (s?.activeAccount) await haltSession(userId, s.activeAccount.account_id, "Parada solicitada por el usuario");
      await cancelPending(userId);
      return { content: { ok: true, message: "Nuevas operaciones detenidas. Los contratos abiertos se supervisan hasta su liquidación; no se garantiza poder cancelarlos." } };
    }
  }
  return { content: { error: `Función no permitida: ${name}` } };
}

export { randomUUID, STATUS_LABEL };
