/**
 * Backtesting de contratos de dígitos sobre ticks históricos oficiales de Deriv.
 * SIMULACIÓN: no hay órdenes reales. Si no se aporta un pago real, se marca como estimación.
 */
import { digitWins, theoreticalProbability, type TradeKind } from "../shared/contracts";
import { makeStrategy, type StrategyId, type StrategyParams } from "./strategies";
import { candidateKey } from "./neural";
import { wilson } from "./stats";

export interface BacktestConfig {
  strategy: StrategyId;
  params?: StrategyParams;
  initialCapital: number;
  stake: number;
  /** Ticks hasta el resultado. */
  durationTicks: number;
  /** Pago total (incluye importe) por unidad apostada, por contrato. Clave kind o kind:digit. */
  payouts?: Record<string, number>;
  /** Margen de la casa asumido cuando no hay pago real (p. ej. 0.05 = 5 %). */
  assumedMargin?: number;
  /** Mínimo de ticks entre entradas. */
  cooldownTicks?: number;
  warmup?: number;
  randomRuns?: number;
  segments?: number;
  outOfSampleFraction?: number;
}

export interface TradeSim {
  index: number;
  kind: TradeKind;
  digit?: number;
  win: boolean;
  profit: number;
  equity: number;
  payoutRatio: number;
  estimatedPayout: boolean;
}

export interface Metrics {
  trades: number;
  wins: number;
  losses: number;
  hitRate: number;
  hitRateCI: [number, number];
  netProfit: number;
  returnPct: number;
  maxDrawdown: number;
  maxDrawdownPct: number;
  maxLoss: number;
  longestWinStreak: number;
  longestLossStreak: number;
  finalEquity: number;
}

export interface BacktestResult {
  simulated: true;
  ticks: number;
  usedEstimatedPayouts: boolean;
  payoutNote: string;
  metrics: Metrics;
  equity: { i: number; equity: number }[];
  trades: TradeSim[];
  inSample: Metrics;
  outOfSample: Metrics;
  segments: Metrics[];
  randomBaseline: { meanProfit: number; meanHitRate: number; p5Profit: number; p95Profit: number; runs: number; beatenBy: number };
}

function payoutFor(kind: TradeKind, digit: number | undefined, cfg: BacktestConfig): { ratio: number; estimated: boolean } {
  const key = digit == null ? kind : `${kind}:${digit}`;
  const real = cfg.payouts?.[key] ?? cfg.payouts?.[kind];
  if (real) return { ratio: real, estimated: false };
  const p = theoreticalProbability(kind, digit) ?? 0.5;
  return { ratio: (1 - (cfg.assumedMargin ?? 0.05)) / p, estimated: true };
}

export function metricsOf(trades: TradeSim[], initial: number): Metrics {
  let equity = initial, peak = initial, maxDd = 0, maxDdPct = 0, maxLoss = 0;
  let ws = 0, ls = 0, bw = 0, bl = 0, wins = 0;
  for (const t of trades) {
    equity += t.profit;
    peak = Math.max(peak, equity);
    maxDd = Math.max(maxDd, peak - equity);
    maxDdPct = Math.max(maxDdPct, peak > 0 ? (peak - equity) / peak : 0);
    maxLoss = Math.min(maxLoss, t.profit);
    if (t.win) { wins++; ws++; ls = 0; bw = Math.max(bw, ws); } else { ls++; ws = 0; bl = Math.max(bl, ls); }
  }
  const n = trades.length;
  return {
    trades: n,
    wins,
    losses: n - wins,
    hitRate: n ? wins / n : 0,
    hitRateCI: wilson(wins, n),
    netProfit: equity - initial,
    returnPct: initial ? (equity - initial) / initial : 0,
    maxDrawdown: maxDd,
    maxDrawdownPct: maxDdPct,
    maxLoss: -maxLoss,
    longestWinStreak: bw,
    longestLossStreak: bl,
    finalEquity: equity,
  };
}

function simulate(digits: number[], cfg: BacktestConfig, strategy: StrategyId, params: StrategyParams = {}): TradeSim[] {
  const decide = makeStrategy(strategy, { ...params, payouts: cfg.payouts });
  const warm = cfg.warmup ?? 100;
  const cooldown = Math.max(cfg.cooldownTicks ?? 0, cfg.durationTicks);
  const trades: TradeSim[] = [];
  let equity = cfg.initialCapital;
  for (let i = warm; i + 1 + cfg.durationTicks < digits.length; ) {
    if (equity < cfg.stake) break;
    const dec = decide(digits.slice(0, i + 1));
    if (!dec) { i++; continue; }
    // Entrada en el tick siguiente a la decisión; resultado en el tick N posterior a la entrada.
    const outcome = digits[i + 1 + cfg.durationTicks]!;
    const win = Boolean(digitWins(dec.kind, outcome, dec.digit));
    const { ratio, estimated } = payoutFor(dec.kind, dec.digit, cfg);
    const profit = win ? cfg.stake * ratio - cfg.stake : -cfg.stake;
    equity += profit;
    trades.push({ index: i, kind: dec.kind, digit: dec.digit, win, profit: Math.round(profit * 100) / 100, equity, payoutRatio: ratio, estimatedPayout: estimated });
    i += 1 + cooldown;
  }
  return trades;
}

export function runBacktest(digits: number[], cfg: BacktestConfig): BacktestResult {
  const trades = simulate(digits, cfg, cfg.strategy, cfg.params);
  const metrics = metricsOf(trades, cfg.initialCapital);
  const oosFrac = cfg.outOfSampleFraction ?? 0.3;
  const splitIdx = Math.floor(digits.length * (1 - oosFrac));
  const inSample = metricsOf(trades.filter((t) => t.index < splitIdx), cfg.initialCapital);
  const outOfSample = metricsOf(trades.filter((t) => t.index >= splitIdx), cfg.initialCapital);

  // Todos los periodos, sin seleccionar los favorables.
  const nSeg = cfg.segments ?? 4;
  const segLen = Math.floor(digits.length / nSeg);
  const segments: Metrics[] = [];
  for (let s = 0; s < nSeg; s++) {
    segments.push(metricsOf(trades.filter((t) => t.index >= s * segLen && t.index < (s + 1) * segLen), cfg.initialCapital));
  }

  const runs = cfg.randomRuns ?? 30;
  const profits: number[] = [];
  const hits: number[] = [];
  for (let r = 0; r < runs; r++) {
    const m = metricsOf(simulate(digits, cfg, "random", { seed: r + 1 }), cfg.initialCapital);
    profits.push(m.netProfit);
    hits.push(m.hitRate);
  }
  profits.sort((a, b) => a - b);
  const q = (p: number) => profits[Math.min(profits.length - 1, Math.floor(p * profits.length))] ?? 0;

  const usedEstimated = trades.some((t) => t.estimatedPayout);
  return {
    simulated: true,
    ticks: digits.length,
    usedEstimatedPayouts: usedEstimated,
    payoutNote: usedEstimated
      ? `Pagos estimados: (1 − ${(cfg.assumedMargin ?? 0.05) * 100} %) / probabilidad teórica. Obtén una cotización real para mayor precisión.`
      : "Pagos tomados de cotizaciones reales de Deriv, aplicados a datos históricos.",
    metrics,
    equity: [{ i: 0, equity: cfg.initialCapital }, ...trades.map((t) => ({ i: t.index, equity: t.equity }))],
    trades: trades.slice(-500),
    inSample,
    outOfSample,
    segments,
    randomBaseline: {
      meanProfit: profits.reduce((a, b) => a + b, 0) / Math.max(1, runs),
      meanHitRate: hits.reduce((a, b) => a + b, 0) / Math.max(1, runs),
      p5Profit: q(0.05),
      p95Profit: q(0.95),
      runs,
      beatenBy: profits.filter((p) => p < metrics.netProfit).length / Math.max(1, runs),
    },
  };
}

export { candidateKey };
