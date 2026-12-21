/** Utilidades estadísticas puras (sin dependencias). */

export function mean(xs: number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN;
}

export function std(xs: number[]): number {
  if (xs.length < 2) return NaN;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1));
}

/** Φ(x) — CDF normal estándar (Abramowitz-Stegun 7.1.26 vía erf). */
export function normalCdf(x: number): number {
  return 0.5 * (1 + erf(x / Math.SQRT2));
}

export function erf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-ax * ax);
  return sign * y;
}

/** Cuantil normal (Acklam). */
export function normalQuantile(p: number): number {
  if (p <= 0 || p >= 1) throw new Error("p fuera de (0,1)");
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const pl = 0.02425;
  let q: number, r: number;
  if (p < pl) {
    q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) / ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1);
  }
  if (p > 1 - pl) {
    q = Math.sqrt(-2 * Math.log(1 - p));
    return -(((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) / ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1);
  }
  q = p - 0.5;
  r = q * q;
  return ((((((a[0]! * r + a[1]!) * r + a[2]!) * r + a[3]!) * r + a[4]!) * r + a[5]!) * q) / (((((b[0]! * r + b[1]!) * r + b[2]!) * r + b[3]!) * r + b[4]!) * r + 1);
}

/** Intervalo de confianza de Wilson para una proporción. */
export function wilson(k: number, n: number, confidence = 0.95): [number, number] {
  if (n <= 0) return [0, 1];
  const z = normalQuantile(1 - (1 - confidence) / 2);
  const p = k / n;
  const den = 1 + (z * z) / n;
  const center = (p + (z * z) / (2 * n)) / den;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / den;
  return [Math.max(0, center - half), Math.min(1, center + half)];
}

export function logGamma(x: number): number {
  // Lanczos
  const g = 7;
  const coef = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61503916999185, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
  x -= 1;
  let a = coef[0]!;
  const t = x + g + 0.5;
  for (let i = 1; i < g + 2; i++) a += coef[i]! / (x + i);
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}

/** Gamma incompleta regularizada superior Q(s, x). */
export function gammaQ(s: number, x: number): number {
  if (x < 0 || s <= 0) return NaN;
  if (x === 0) return 1;
  if (x < s + 1) {
    // serie para P, luego 1-P
    let sum = 1 / s, term = sum;
    for (let n = 1; n < 500; n++) {
      term *= x / (s + n);
      sum += term;
      if (Math.abs(term) < Math.abs(sum) * 1e-14) break;
    }
    return 1 - sum * Math.exp(-x + s * Math.log(x) - logGamma(s));
  }
  // fracción continua (Lentz)
  let b = x + 1 - s, c = 1 / 1e-300, d = 1 / b, h = d;
  for (let i = 1; i < 500; i++) {
    const an = -i * (i - s);
    b += 2;
    d = an * d + b; if (Math.abs(d) < 1e-300) d = 1e-300;
    c = b + an / c; if (Math.abs(c) < 1e-300) c = 1e-300;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-14) break;
  }
  return Math.exp(-x + s * Math.log(x) - logGamma(s)) * h;
}

export function chiSquarePValue(stat: number, df: number): number {
  return Math.min(1, Math.max(0, gammaQ(df / 2, stat / 2)));
}

/** Prueba χ² de bondad de ajuste a una distribución uniforme. */
export function chiSquareUniform(counts: number[]): { stat: number; df: number; pValue: number } {
  const n = counts.reduce((a, b) => a + b, 0);
  const k = counts.length;
  if (n === 0) return { stat: 0, df: k - 1, pValue: 1 };
  const e = n / k;
  const stat = counts.reduce((a, c) => a + (c - e) ** 2 / e, 0);
  return { stat, df: k - 1, pValue: chiSquarePValue(stat, k - 1) };
}

/** Prueba χ² de homogeneidad entre dos vectores de conteos (detección de cambios). */
export function chiSquareHomogeneity(a: number[], b: number[]): { stat: number; df: number; pValue: number } {
  const na = a.reduce((x, y) => x + y, 0);
  const nb = b.reduce((x, y) => x + y, 0);
  const n = na + nb;
  let stat = 0, df = 0;
  for (let i = 0; i < a.length; i++) {
    const col = a[i]! + b[i]!;
    if (col === 0) continue;
    df++;
    const ea = (col * na) / n, eb = (col * nb) / n;
    stat += (a[i]! - ea) ** 2 / ea + (b[i]! - eb) ** 2 / eb;
  }
  df = Math.max(1, df - 1);
  return { stat, df, pValue: chiSquarePValue(stat, df) };
}

/** p-valor bilateral de la prueba binomial (exacta para n ≤ 5000, normal con corrección si no). */
export function binomialTest(k: number, n: number, p0: number): number {
  if (n === 0) return 1;
  if (n > 5000) {
    const m = n * p0, s = Math.sqrt(n * p0 * (1 - p0));
    const z = (Math.abs(k - m) - 0.5) / s;
    return Math.min(1, 2 * (1 - normalCdf(Math.max(0, z))));
  }
  const lp = (i: number) => logGamma(n + 1) - logGamma(i + 1) - logGamma(n - i + 1) + i * Math.log(p0) + (n - i) * Math.log(1 - p0);
  const pk = lp(k);
  let total = 0;
  for (let i = 0; i <= n; i++) {
    const li = lp(i);
    if (li <= pk + 1e-9) total += Math.exp(li);
  }
  return Math.min(1, total);
}

/** Prueba de rachas de Wald–Wolfowitz sobre una secuencia binaria. */
export function runsTest(seq: boolean[]): { runs: number; z: number; pValue: number } {
  const n1 = seq.filter(Boolean).length;
  const n2 = seq.length - n1;
  if (n1 === 0 || n2 === 0) return { runs: seq.length ? 1 : 0, z: 0, pValue: 1 };
  let runs = 1;
  for (let i = 1; i < seq.length; i++) if (seq[i] !== seq[i - 1]) runs++;
  const n = n1 + n2;
  const mu = (2 * n1 * n2) / n + 1;
  const varr = (2 * n1 * n2 * (2 * n1 * n2 - n)) / (n * n * (n - 1));
  const z = (runs - mu) / Math.sqrt(varr);
  return { runs, z, pValue: 2 * (1 - normalCdf(Math.abs(z))) };
}

export function entropy(counts: number[]): number {
  const n = counts.reduce((a, b) => a + b, 0);
  if (!n) return 0;
  return -counts.reduce((a, c) => (c ? a + (c / n) * Math.log2(c / n) : a), 0);
}

/** Generador pseudoaleatorio reproducible (mulberry32) para simulaciones. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
