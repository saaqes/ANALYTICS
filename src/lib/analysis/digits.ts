import { binomialTest, chiSquareHomogeneity, chiSquareUniform, entropy, runsTest, std, wilson } from "./stats";

export interface Tick {
  epoch: number;
  quote: number;
}

export const WINDOWS = [10, 50, 100, 500, 1000] as const;

export function decimalsFromPip(pipSize: number): number {
  if (!(pipSize > 0)) return 2;
  // pip_size puede venir como 0.01 o como número de decimales (2)
  if (pipSize >= 1 && Number.isInteger(pipSize)) return pipSize;
  return Math.max(0, Math.round(-Math.log10(pipSize)));
}

/** Último dígito tal como lo muestra Deriv (respetando decimales del mercado, incluidos ceros finales). */
export function lastDigit(quote: number, decimals: number): number {
  const s = quote.toFixed(decimals);
  return Number(s[s.length - 1]);
}

export interface WindowStats {
  size: number;
  n: number;
  counts: number[];
  freqs: number[];
  /** IC95 de Wilson para la frecuencia observada de cada dígito. */
  ci: [number, number][];
  most: number[];
  least: number[];
  even: number;
  odd: number;
  /** over[k] = proporción de dígitos > k, under[k] = proporción < k */
  over: number[];
  under: number[];
  chi2: { stat: number; df: number; pValue: number };
  entropyBits: number;
}

export interface Anomaly {
  kind: "digit_deviation" | "distribution" | "change" | "parity_runs";
  message: string;
  pValue: number;
}

export interface DigitAnalysis {
  total: number;
  last: number | null;
  windows: WindowStats[];
  /** Ticks transcurridos desde la última aparición de cada dígito (null = no apareció). */
  gaps: (number | null)[];
  streak: { digit: number | null; length: number; parity: "even" | "odd" | null; parityLength: number };
  longestParityRun: number;
  volatility: { returnsStd: number | null; window: number };
  change: { stat: number; pValue: number } | null;
  anomalies: Anomaly[];
  sampleQuality: "insuficiente" | "baja" | "media" | "buena";
  /** Tamaño de muestra necesario para detectar una desviación de ±2 pp sobre 10 % con 95 % / 80 %. */
  sampleNeededFor2pp: number;
  theoretical: { digit: number; even: number; odd: number };
}

export function windowStats(digits: number[], size: number): WindowStats {
  const slice = digits.slice(-size);
  const n = slice.length;
  const counts = Array(10).fill(0) as number[];
  for (const d of slice) counts[d]!++;
  const freqs = counts.map((c) => (n ? c / n : 0));
  const max = Math.max(...counts), min = Math.min(...counts);
  const even = counts.reduce((a, c, i) => (i % 2 === 0 ? a + c : a), 0);
  const over: number[] = [], under: number[] = [];
  for (let k = 0; k <= 9; k++) {
    over.push(n ? counts.slice(k + 1).reduce((a, b) => a + b, 0) / n : 0);
    under.push(n ? counts.slice(0, k).reduce((a, b) => a + b, 0) / n : 0);
  }
  return {
    size,
    n,
    counts,
    freqs,
    ci: counts.map((c) => wilson(c, n)),
    most: n ? counts.flatMap((c, i) => (c === max ? [i] : [])) : [],
    least: n ? counts.flatMap((c, i) => (c === min ? [i] : [])) : [],
    even: n ? even / n : 0,
    odd: n ? (n - even) / n : 0,
    over,
    under,
    chi2: chiSquareUniform(counts),
    entropyBits: entropy(counts),
  };
}

export function analyzeDigits(ticks: Tick[], decimals: number): DigitAnalysis {
  const digits = ticks.map((t) => lastDigit(t.quote, decimals));
  const total = digits.length;
  const windows = WINDOWS.map((w) => windowStats(digits, w));

  const gaps: (number | null)[] = Array(10).fill(null);
  for (let i = total - 1, seen = 0; i >= 0 && seen < 10; i--) {
    const d = digits[i]!;
    if (gaps[d] === null) {
      gaps[d] = total - 1 - i;
      seen++;
    }
  }

  let digitStreak = 0, parityStreak = 0;
  const last = total ? digits[total - 1]! : null;
  if (last !== null) {
    for (let i = total - 1; i >= 0 && digits[i] === last; i--) digitStreak++;
    for (let i = total - 1; i >= 0 && digits[i]! % 2 === last % 2; i--) parityStreak++;
  }
  let longest = 0, cur = 0;
  for (let i = 0; i < total; i++) {
    cur = i > 0 && digits[i]! % 2 === digits[i - 1]! % 2 ? cur + 1 : 1;
    longest = Math.max(longest, cur);
  }

  const volWin = Math.min(ticks.length, 500);
  const prices = ticks.slice(-volWin).map((t) => t.quote);
  const rets: number[] = [];
  for (let i = 1; i < prices.length; i++) if (prices[i - 1]! > 0) rets.push(Math.log(prices[i]! / prices[i - 1]!));
  const returnsStd = rets.length > 2 ? std(rets) : null;

  // Cambio estadístico: compara la mitad reciente con la anterior en la ventana de 1000.
  let change: DigitAnalysis["change"] = null;
  const big = digits.slice(-1000);
  if (big.length >= 200) {
    const half = Math.floor(big.length / 2);
    const a = Array(10).fill(0) as number[], b = Array(10).fill(0) as number[];
    big.slice(0, half).forEach((d) => a[d]!++);
    big.slice(half).forEach((d) => b[d]!++);
    const h = chiSquareHomogeneity(a, b);
    change = { stat: h.stat, pValue: h.pValue };
  }

  const anomalies: Anomaly[] = [];
  const w = windows.find((x) => x.size === 1000)!;
  const ref = w.n >= 100 ? w : windows.find((x) => x.size === 500)!;
  if (ref.n >= 100) {
    // Corrección de Bonferroni: 10 pruebas simultáneas.
    const alpha = 0.01 / 10;
    ref.counts.forEach((c, d) => {
      const p = binomialTest(c, ref.n, 0.1);
      if (p < alpha)
        anomalies.push({ kind: "digit_deviation", pValue: p, message: `Dígito ${d}: ${(100 * c / ref.n).toFixed(1)} % en ${ref.n} ticks (teórico 10 %)` });
    });
    if (ref.chi2.pValue < 0.001)
      anomalies.push({ kind: "distribution", pValue: ref.chi2.pValue, message: `Distribución no uniforme (χ²=${ref.chi2.stat.toFixed(1)}, p=${ref.chi2.pValue.toExponential(1)})` });
    const runs = runsTest(digits.slice(-ref.n).map((d) => d % 2 === 0));
    if (runs.pValue < 0.001)
      anomalies.push({ kind: "parity_runs", pValue: runs.pValue, message: `Rachas par/impar atípicas (z=${runs.z.toFixed(2)})` });
  }
  if (change && change.pValue < 0.001)
    anomalies.push({ kind: "change", pValue: change.pValue, message: `Cambio entre las dos mitades de la muestra (p=${change.pValue.toExponential(1)})` });

  const sampleQuality = total < 50 ? "insuficiente" : total < 300 ? "baja" : total < 1000 ? "media" : "buena";
  // n ≈ (z_{α/2}·√(p0 q0) + z_β·√(p1 q1))² / (p1-p0)²
  const p0 = 0.1, p1 = 0.12;
  const sampleNeededFor2pp = Math.ceil(((1.96 * Math.sqrt(p0 * (1 - p0)) + 0.8416 * Math.sqrt(p1 * (1 - p1))) ** 2) / (p1 - p0) ** 2);

  return {
    total,
    last,
    windows,
    gaps,
    streak: { digit: last, length: digitStreak, parity: last === null ? null : last % 2 === 0 ? "even" : "odd", parityLength: parityStreak },
    longestParityRun: longest,
    volatility: { returnsStd, window: volWin },
    change,
    anomalies,
    sampleQuality,
    sampleNeededFor2pp,
    theoretical: { digit: 0.1, even: 0.5, odd: 0.5 },
  };
}
