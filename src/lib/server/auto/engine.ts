import { randomUUID } from "node:crypto";
import { one, query } from "../db";
import { audit } from "../audit";
import { hub } from "../realtime/hub";
import { singleton } from "../singleton";
import { market } from "../deriv/market";
import { sessions } from "../deriv/session";
import { execute, quote, TradeError } from "../trading/service";
import { analyzeDigits, decimalsFromPip, lastDigit } from "../../analysis/digits";
import { makeStrategy } from "../../analysis/strategies";
import { candidateKey, runNeuralEngine, STATUS_LABEL } from "../../analysis/neural";
import type { AutoConfig } from "../../shared/auto";

interface Runner {
  runId: string;
  userId: string;
  accountId: string;
  config: AutoConfig;
  status: "running" | "paused" | "stopped";
  startedAt: number;
  lastDecision: string;
  lastEvaluatedAt: number;
  busy: boolean;
  timer: NodeJS.Timeout | null;
  unsubTicks: (() => void) | null;
  tradesPlaced: number;
  /** Ratios payout/importe de cotizaciones reales, cacheados 60 s para respetar los límites de Deriv. */
  payoutCache: Map<string, { ratio: number; at: number }>;
}

/**
 * Modo automático. Cada ciclo:
 *  1. Límites propios de la ejecución (operaciones, pérdida, objetivo, tiempo, riesgo).
 *  2. La estrategia propone (o no) un contrato.
 *  3. El Neural Engine debe VALIDAR la ventaja con el pago real cotizado; si no, no opera.
 *  4. Cada contrato pasa por el Risk Shield del backend (execute()).
 * Nunca aumenta importes tras pérdidas. Se pausa si se pierde la conexión.
 */
class AutoEngine {
  private runners = new Map<string, Runner>();

  status(userId: string) {
    const r = this.runners.get(userId);
    if (!r) return null;
    return {
      runId: r.runId, status: r.status, config: r.config, startedAt: r.startedAt,
      lastDecision: r.lastDecision, lastEvaluatedAt: r.lastEvaluatedAt, tradesPlaced: r.tradesPlaced,
    };
  }

  private push(r: Runner) {
    hub().send(r.userId, { type: "auto", run: this.status(r.userId) as Record<string, unknown> });
  }

  async start(userId: string, config: AutoConfig, ip?: string | null) {
    const existing = this.runners.get(userId);
    if (existing && existing.status !== "stopped") throw new TradeError("AutoRunning", "Ya hay una ejecución automática activa");
    if (config.strategy === "fixed" && !config.kind) throw new TradeError("InvalidParams", "La estrategia fija requiere un contrato");
    if (config.stake * config.batchSize > config.maxRisk) throw new TradeError("InvalidParams", "El riesgo del lote supera el riesgo máximo acumulado");
    const s = await sessions().connected(userId);
    const row = await one<{ id: string }>(
      `INSERT INTO auto_runs (user_id, account_id, config, status) VALUES ($1,$2,$3,'running') RETURNING id`,
      [userId, s.activeAccount!.account_id, JSON.stringify(config)],
    );
    const r: Runner = {
      runId: row!.id, userId, accountId: s.activeAccount!.account_id, config, status: "running", startedAt: Date.now(),
      lastDecision: "Iniciando", lastEvaluatedAt: 0, busy: false, timer: null, unsubTicks: null, tradesPlaced: 0, payoutCache: new Map(),
    };
    this.runners.set(userId, r);
    r.unsubTicks = await market().subscribe(config.symbol, () => undefined);
    s.on("status", (st: string) => {
      if (st !== "open" && r.status === "running") this.pause(userId, "Pausa automática por desconexión").catch(() => undefined);
    });
    r.timer = setInterval(() => void this.cycle(r), 1000);
    await audit(userId, "auto.start", { runId: r.runId, config }, ip);
    this.push(r);
    return this.status(userId);
  }

  async pause(userId: string, reason = "Pausado por el usuario") {
    const r = this.runners.get(userId);
    if (!r || r.status !== "running") return this.status(userId);
    r.status = "paused";
    r.lastDecision = reason;
    await query(`UPDATE auto_runs SET status='paused' WHERE id=$1`, [r.runId]);
    await audit(userId, "auto.pause", { runId: r.runId, reason });
    this.push(r);
    return this.status(userId);
  }

  async resume(userId: string) {
    const r = this.runners.get(userId);
    if (!r || r.status !== "paused") throw new TradeError("NotPaused", "No hay una ejecución en pausa");
    const s = await sessions().connected(userId);
    if (s.activeAccount?.account_id !== r.accountId) throw new TradeError("AccountChanged", "La cuenta activa cambió; inicia una nueva ejecución");
    r.status = "running";
    r.lastDecision = "Reanudado por el usuario";
    await query(`UPDATE auto_runs SET status='running' WHERE id=$1`, [r.runId]);
    await audit(userId, "auto.resume", { runId: r.runId });
    this.push(r);
    return this.status(userId);
  }

  async stop(userId: string, reason = "Detenido por el usuario") {
    const r = this.runners.get(userId);
    if (!r || r.status === "stopped") return this.status(userId);
    r.status = "stopped";
    r.lastDecision = reason;
    if (r.timer) clearInterval(r.timer);
    r.unsubTicks?.();
    await query(`UPDATE auto_runs SET status='stopped', ended_at=now(), stop_reason=$2 WHERE id=$1`, [r.runId, reason]);
    await audit(userId, "auto.stop", { runId: r.runId, reason });
    this.push(r);
    return this.status(userId);
  }

  private async runStats(r: Runner) {
    return one<{ n: string; net: string | null; open_stake: string | null; open_n: string }>(
      `SELECT count(*) n,
              sum(profit) FILTER (WHERE status IN ('won','lost','sold')) net,
              sum(stake) FILTER (WHERE status IN ('open','pending')) open_stake,
              count(*) FILTER (WHERE status IN ('open','pending')) open_n
       FROM trades WHERE auto_run_id=$1`,
      [r.runId],
    );
  }

  private async cycle(r: Runner) {
    if (r.status !== "running" || r.busy) return;
    r.busy = true;
    try {
      const c = r.config;
      const st = await this.runStats(r);
      const n = Number(st?.n ?? 0), net = Number(st?.net ?? 0), openStake = Number(st?.open_stake ?? 0), openN = Number(st?.open_n ?? 0);
      if (Date.now() - r.startedAt > c.maxRuntimeMin * 60_000) return void (await this.stop(r.userId, "Tiempo máximo alcanzado"));
      if (n >= c.maxTrades && openN === 0) return void (await this.stop(r.userId, "Cantidad máxima de operaciones alcanzada"));
      if (-net >= c.maxLoss) return void (await this.stop(r.userId, "Límite de pérdidas de la ejecución alcanzado"));
      if (c.profitTarget != null && net >= c.profitTarget) return void (await this.stop(r.userId, "Objetivo de ganancias alcanzado"));
      if (n >= c.maxTrades) return;
      if (openN >= c.maxConcurrent) return;

      const ticks = market().buffer(c.symbol);
      const decimals = decimalsFromPip(market().pipSize(c.symbol));
      const digits = ticks.map((t) => lastDigit(t.quote, decimals));
      if (digits.length < c.minSample) {
        r.lastDecision = `Analizando: ${digits.length}/${c.minSample} ticks`;
        return;
      }
      const lastEpoch = ticks[ticks.length - 1]?.epoch ?? 0;
      if (lastEpoch === r.lastEvaluatedAt) return; // espera un tick nuevo
      r.lastEvaluatedAt = lastEpoch;

      const proposal = makeStrategy(c.strategy, { kind: c.kind, digit: c.digit })(digits);
      if (!proposal) {
        r.lastDecision = "La estrategia no propone entrada";
        return this.push(r);
      }
      // Pago real de Deriv para la validación (sin comprar)
      const key = candidateKey(proposal);
      let cached = r.payoutCache.get(key);
      if (!cached || Date.now() - cached.at > 60_000) {
        const q = await quote(r.userId, { symbol: c.symbol, kind: proposal.kind, digit: proposal.digit, stake: c.stake, duration: c.durationTicks, durationUnit: "t" });
        cached = { ratio: q.payout / q.askPrice, at: Date.now() };
        r.payoutCache.set(key, cached);
      }
      const rep = runNeuralEngine(c.symbol, digits, {
        horizon: c.durationTicks,
        candidates: [proposal],
        payouts: { [key]: cached.ratio },
      });
      const res = rep.results[0]!;
      if (res.status !== "VALIDATED") {
        r.lastDecision = `${res.label}: ${STATUS_LABEL[res.status]} — no se opera`;
        return this.push(r);
      }
      // Lote: cada entrada vuelve a pasar por los límites de la ejecución y por el Risk Shield.
      const slots = Math.min(c.batchSize, c.maxConcurrent - openN, c.maxTrades - n);
      for (let i = 0; i < slots; i++) {
        if (r.status !== "running") break;
        const potentialLoss = openStake + c.stake * (i + 1);
        if (potentialLoss > c.maxRisk || -net + potentialLoss > c.maxLoss) {
          r.lastDecision = "Riesgo acumulado del lote alcanzado";
          break;
        }
        try {
          await execute(r.userId, {
            params: { symbol: c.symbol, kind: proposal.kind, digit: proposal.digit, stake: c.stake, duration: c.durationTicks, durationUnit: "t" },
            method: "auto",
            idempotencyKey: `auto:${r.runId}:${randomUUID()}`,
            autoRunId: r.runId,
            expectedAccountId: r.accountId,
          });
          r.tradesPlaced++;
          r.lastDecision = `${res.label} ejecutado (señal validada)`;
        } catch (e) {
          const err = e as TradeError;
          r.lastDecision = `Bloqueado: ${err.message}`;
          if (["HALTED", "MAX_LOSSES", "MAX_CONSECUTIVE", "MAX_SESSION_LOSS", "PROFIT_TARGET", "REAL_DISABLED", "AccountChanged"].includes(err.code)) {
            await this.stop(r.userId, `Risk Shield: ${err.message}`);
          } else if (["Disconnected", "Timeout", "NotConnected"].includes(err.code)) {
            await this.pause(r.userId, "Pausa automática por desconexión");
          }
          break;
        }
        if (i < slots - 1) await new Promise((res) => setTimeout(res, c.batchIntervalMs));
      }
      this.push(r);
    } catch (e) {
      r.lastDecision = `Error: ${(e as Error).message}`;
      this.push(r);
    } finally {
      r.busy = false;
    }
  }

  /** Parada de emergencia: detiene el modo automático (los contratos abiertos siguen hasta su liquidación). */
  async emergency(userId: string) {
    await this.stop(userId, "Parada de emergencia");
  }
}

export const autoEngine = () => singleton("auto", () => new AutoEngine());
export { analyzeDigits };
