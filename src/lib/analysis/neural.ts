/**
 * NEXORA Neural Engine
 * --------------------
 * Combina distribución empírica, regresión logística (clasificador), detección de anomalías
 * y validación walk-forward fuera de muestra. NO inventa probabilidades: cada número sale de
 * los ticks recibidos y la señal solo se valida si la ventaja sobrevive a datos independientes
 * con corrección por comparaciones múltiples.
 */
import { digitWins, theoreticalProbability, type TradeKind } from "../shared/contracts";
import { normalQuantile, wilson } from "./stats";

export type SignalStatus = "ANALYZING" | "EVALUATING" | "NO_EDGE" | "HIGH_RISK" | "VALIDATED";

export const STATUS_LABEL: Record<SignalStatus, string> = {
  ANALYZING: "Analizando",
  EVALUATING: "Señal en evaluación",
  NO_EDGE: "Sin ventaja estadística demostrada",
  HIGH_RISK: "Riesgo elevado",
  VALIDATED: "Señal validada",
};

export interface Candidate {
  kind: TradeKind;
  digit?: number;
}

export interface CandidateResult extends Candidate {
  label: string;
  theoretical: number;
  /** Frecuencia observada en toda la muestra */
  observed: number;
  observedCI: [number, number];
  /** Probabilidad estimada (acierto fuera de muestra de las entradas que el modelo habría tomado) */
  estimate: number | null;
  estimateCI: [number, number] | null;
  oosTrades: number;
  oosWins: number;
  /** Skill de Brier del clasificador frente a la probabilidad teórica (fuera de muestra). >0 = mejor. */
  brierSkill: number | null;
  modelProbNow: number | null;
  payoutRatio: number | null;
  breakEven: number | null;
  /** Rentabilidad esperada por unidad apostada usando el límite inferior del IC (conservador) */
  expectedReturnLow: number | null;
  expectedReturn: number | null;
  risk: "bajo" | "medio" | "alto";
  status: SignalStatus;
  reasons: string[];
}

export interface EngineOptions {
  /** Ticks de horizonte del contrato (resultado en el tick N tras la entrada). */
  horizon?: number;
  trainFraction?: number;
  minSample?: number;
  minOosTrades?: number;
  confidence?: number;
  /** payout/stake por candidato (de una cotización real de Deriv). Clave: kind o kind:digit */
  payouts?: Record<string, number>;
  candidates?: Candidate[];
}

export function candidateKey(c: Candidate): string {
  return c.digit == null ? c.kind : `${c.kind}:${c.digit}`;
}

export function defaultCandidates(): Candidate[] {
  const out: Candidate[] = [{ kind: "EVEN" }, { kind: "ODD" }];
  for (let d = 0; d <= 8; d++) out.push({ kind: "OVER", digit: d });
  for (let d = 1; d <= 9; d++) out.push({ kind: "UNDER", digit: d });
  for (let d = 0; d <= 9; d++) out.push({ kind: "MATCHES", digit: d }, { kind: "DIFFERS", digit: d });
  return out;
}

function label(c: Candidate) {
  const names: Partial<Record<TradeKind, string>> = { EVEN: "Even", ODD: "Odd", OVER: "Over", UNDER: "Under", MATCHES: "Matches", DIFFERS: "Differs" };
  return c.digit == null ? names[c.kind] ?? c.kind : `${names[c.kind] ?? c.kind} ${c.digit}`;
}

// ---------------- Regresión logística (IRLS con regularización L2) ----------------

function sigmoid(z: number) {
  return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
}

function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[piv]![c]!)) piv = r;
    [M[c], M[piv]] = [M[piv]!, M[c]!];
    const p = M[c]![c]!;
    if (Math.abs(p) < 1e-12) continue;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r]![c]! / p;
      for (let k = c; k <= n; k++) M[r]![k]! -= f * M[c]![k]!;
    }
  }
  return M.map((row, i) => (Math.abs(row[i]!) < 1e-12 ? 0 : row[n]! / row[i]!));
}

export function fitLogistic(X: number[][], y: number[], lambda = 1, iters = 8): number[] {
  const f = X[0]?.length ?? 0;
  let w = Array(f).fill(0) as number[];
  for (let it = 0; it < iters; it++) {
    const H = Array.from({ length: f }, () => Array(f).fill(0) as number[]);
    const g = Array(f).fill(0) as number[];
    for (let i = 0; i < X.length; i++) {
      const x = X[i]!;
      let z = 0;
      for (let j = 0; j < f; j++) z += w[j]! * x[j]!;
      const p = sigmoid(z);
      const r = p * (1 - p);
      const e = p - y[i]!;
      for (let j = 0; j < f; j++) {
        g[j]! += e * x[j]!;
        const rxj = r * x[j]!;
        for (let k = j; k < f; k++) H[j]![k]! += rxj * x[k]!;
      }
    }
    for (let j = 0; j < f; j++) {
      for (let k = 0; k < j; k++) H[j]![k] = H[k]![j]!;
      if (j > 0) { H[j]![j]! += lambda; g[j]! += lambda * w[j]!; }
    }
    const step = solve(H, g);
    w = w.map((wi, j) => wi - step[j]!);
    if (Math.max(...step.map(Math.abs)) < 1e-6) break;
  }
  return w;
}

export function predict(w: number[], x: number[]): number {
  let z = 0;
  for (let j = 0; j < w.length; j++) z += w[j]! * x[j]!;
  return sigmoid(z);
}

/** Características disponibles en el instante t (sin mirar el futuro). */
function features(digits: number[], wins: number[], t: number, p0: number): number[] {
  const d = digits[t]!;
  const rate = (k: number) => {
    const s = Math.max(0, t - k + 1);
    let c = 0;
    for (let i = s; i <= t; i++) c += wins[i]!;
    return c / (t - s + 1) - p0;
  };
  return [1, d % 2, d / 9 - 0.5, wins[t]! - p0, wins[t - 1]! - p0, rate(10), rate(50), rate(200)];
}

// ---------------- Motor ----------------

export interface EngineReport {
  symbol: string;
  sampleSize: number;
  horizon: number;
  generatedAt: number;
  results: CandidateResult[];
  best: CandidateResult | null;
  decision: { trade: boolean; reason: string; candidate: CandidateResult | null };
  lag1Autocorr: number | null;
}

export function runNeuralEngine(symbol: string, digits: number[], opts: EngineOptions = {}): EngineReport {
  const horizon = Math.max(1, opts.horizon ?? 1);
  const trainFraction = opts.trainFraction ?? 0.7;
  const minSample = opts.minSample ?? 300;
  const minOosTrades = opts.minOosTrades ?? 100;
  const confidence = opts.confidence ?? 0.95;
  const candidates = opts.candidates ?? defaultCandidates();
  // Bonferroni: el nivel de confianza se ajusta al número de hipótesis evaluadas.
  const adjConfidence = 1 - (1 - confidence) / candidates.length;
  const n = digits.length;

  let lag1: number | null = null;
  if (n > 30) {
    const m = digits.reduce((a, b) => a + b, 0) / n;
    let num = 0, den = 0;
    for (let i = 0; i < n; i++) {
      den += (digits[i]! - m) ** 2;
      if (i > 0) num += (digits[i]! - m) * (digits[i - 1]! - m);
    }
    lag1 = den ? num / den : 0;
  }

  const results: CandidateResult[] = candidates.map((c) => {
    const p0 = theoreticalProbability(c.kind, c.digit) ?? 0.5;
    const wins = digits.map((d) => (digitWins(c.kind, d, c.digit) ? 1 : 0));
    const k = wins.reduce((a: number, b: number) => a + b, 0);
    const payoutRatio = opts.payouts?.[candidateKey(c)] ?? null;
    const breakEven = payoutRatio ? 1 / payoutRatio : null;
    const base: CandidateResult = {
      ...c,
      label: label(c),
      theoretical: p0,
      observed: n ? k / n : 0,
      observedCI: wilson(k, n, confidence),
      estimate: null,
      estimateCI: null,
      oosTrades: 0,
      oosWins: 0,
      brierSkill: null,
      modelProbNow: null,
      payoutRatio,
      breakEven,
      expectedReturn: null,
      expectedReturnLow: null,
      risk: p0 < 0.3 ? "alto" : p0 < 0.6 ? "medio" : "bajo",
      status: "ANALYZING",
      reasons: [],
    };
    if (n < minSample) {
      base.reasons.push(`Muestra insuficiente: ${n}/${minSample} ticks`);
      return base;
    }

    // Conjunto supervisado: features en t, objetivo = gana en t + horizon
    const start = 2;
    const X: number[][] = [], y: number[] = [];
    for (let t = start; t + horizon < n; t++) {
      X.push(features(digits, wins, t, p0));
      y.push(wins[t + horizon]!);
    }
    const split = Math.floor(X.length * trainFraction);
    const w = fitLogistic(X.slice(0, split), y.slice(0, split));
    const threshold = breakEven ?? p0 + 0.02;
    let bModel = 0, bBase = 0, trades = 0, tw = 0;
    for (let i = split; i < X.length; i++) {
      const ph = predict(w, X[i]!);
      bModel += (ph - y[i]!) ** 2;
      bBase += (p0 - y[i]!) ** 2;
      if (ph > threshold) {
        trades++;
        tw += y[i]!;
      }
    }
    const testN = X.length - split;
    base.brierSkill = bBase > 0 ? 1 - bModel / bBase : null;
    base.oosTrades = trades;
    base.oosWins = tw;
    base.modelProbNow = predict(w, features(digits, wins, n - 1, p0));

    if (trades > 0) {
      base.estimate = tw / trades;
      base.estimateCI = wilson(tw, trades, adjConfidence);
    } else {
      // El modelo no encontró entradas: se informa la frecuencia observada fuera de muestra.
      const ko = y.slice(split).reduce((a, b) => a + b, 0);
      base.estimate = testN ? ko / testN : null;
      base.estimateCI = testN ? wilson(ko, testN, adjConfidence) : null;
    }
    if (payoutRatio && base.estimate != null && base.estimateCI) {
      base.expectedReturn = base.estimate * payoutRatio - 1;
      base.expectedReturnLow = base.estimateCI[0] * payoutRatio - 1;
    }

    const ciWidth = base.estimateCI ? base.estimateCI[1] - base.estimateCI[0] : 1;
    if (ciWidth > 0.15) base.risk = "alto";

    // ------ Estado de la señal ------
    if (!payoutRatio) base.reasons.push("Pago no disponible: no se puede calcular el equilibrio");
    if (trades < minOosTrades) base.reasons.push(`Pocas entradas fuera de muestra (${trades}/${minOosTrades})`);
    if (base.brierSkill != null && base.brierSkill <= 0) base.reasons.push("El clasificador no supera a la probabilidad teórica");

    const lo = base.estimateCI?.[0] ?? 0;
    const hi = base.estimateCI?.[1] ?? 0;
    if (breakEven != null && trades >= minOosTrades && lo > breakEven && (base.brierSkill ?? 0) > 0) {
      base.status = base.risk === "alto" ? "HIGH_RISK" : "VALIDATED";
      if (base.status === "HIGH_RISK") base.reasons.push("Ventaja estimada pero con varianza elevada");
    } else if (breakEven != null && hi < breakEven) {
      base.status = "NO_EDGE";
      base.reasons.push(`Ni el límite superior del IC (${(hi * 100).toFixed(1)} %) alcanza el equilibrio (${(breakEven * 100).toFixed(1)} %)`);
    } else if (base.estimate != null && base.estimate > (breakEven ?? p0) && trades > 0) {
      base.status = "EVALUATING";
    } else {
      base.status = "NO_EDGE";
    }
    return base;
  });

  const ranked = [...results].sort((a, b) => (b.expectedReturnLow ?? -Infinity) - (a.expectedReturnLow ?? -Infinity));
  const validated = ranked.filter((r) => r.status === "VALIDATED");
  const best = validated[0] ?? ranked.find((r) => r.status === "EVALUATING") ?? ranked[0] ?? null;
  const decision = validated[0]
    ? { trade: true, reason: `${validated[0].label}: ventaja validada fuera de muestra`, candidate: validated[0] }
    : {
        trade: false,
        reason: n < minSample ? "Recopilando datos" : "Ningún contrato muestra una ventaja estadística validada. No operar.",
        candidate: null,
      };
  return { symbol, sampleSize: n, horizon, generatedAt: Date.now(), results, best, decision, lag1Autocorr: lag1 };
}

/** z para un nivel de confianza ajustado (exportado para la UI/pruebas). */
export function zFor(confidence: number) {
  return normalQuantile(1 - (1 - confidence) / 2);
}
