import type { ContractType, Signal, Tick } from "./types";

export function decimalsFromPip(pipSize: number): number {
  if (!(pipSize > 0)) return 2;
  if (pipSize >= 1 && Number.isInteger(pipSize)) return pipSize;
  return Math.max(0, Math.round(-Math.log10(pipSize)));
}

export function lastDigit(quote: number, decimals: number): number {
  const text = quote.toFixed(decimals);
  return Number(text[text.length - 1]);
}

export function digitsFromTicks(ticks: Tick[], decimals: number): number[] {
  return ticks.map((tick) => lastDigit(tick.quote, decimals));
}

export interface DigitSnapshot {
  digits: number[];
  counts: number[];
  freqs: number[];
  even: number;
  odd: number;
  last: number | null;
  parityStreak: number;
  digitStreak: number;
  gaps: number[];
  hottest: number;
  coldest: number;
}

export function snapshot(digits: number[], windowSize = 100): DigitSnapshot {
  const slice = digits.slice(-windowSize);
  const counts = Array.from({ length: 10 }, () => 0);
  for (const digit of slice) counts[digit] += 1;
  const n = slice.length || 1;
  const freqs = counts.map((count) => count / n);
  const evenCount = counts.reduce((sum, count, digit) => (digit % 2 === 0 ? sum + count : sum), 0);
  const last = slice.length ? slice[slice.length - 1] : null;
  let parityStreak = 0;
  let digitStreak = 0;
  if (last !== null) {
    for (let i = slice.length - 1; i >= 0 && slice[i] % 2 === last % 2; i -= 1) parityStreak += 1;
    for (let i = slice.length - 1; i >= 0 && slice[i] === last; i -= 1) digitStreak += 1;
  }
  const gaps = Array.from({ length: 10 }, () => slice.length);
  for (let i = slice.length - 1; i >= 0; i -= 1) {
    const digit = slice[i];
    if (gaps[digit] === slice.length) gaps[digit] = slice.length - 1 - i;
  }
  let hottest = 0;
  let coldest = 0;
  for (let digit = 1; digit < 10; digit += 1) {
    if (counts[digit] > counts[hottest]) hottest = digit;
    if (counts[digit] < counts[coldest]) coldest = digit;
  }
  return {
    digits: slice,
    counts,
    freqs,
    even: evenCount / n,
    odd: 1 - evenCount / n,
    last,
    parityStreak,
    digitStreak,
    gaps,
    hottest,
    coldest,
  };
}

function wins(contract: ContractType, barrier: string | undefined, digit: number): boolean {
  const value = barrier === undefined ? 0 : Number(barrier);
  if (contract === "DIGITEVEN") return digit % 2 === 0;
  if (contract === "DIGITODD") return digit % 2 === 1;
  if (contract === "DIGITOVER") return digit > value;
  if (contract === "DIGITUNDER") return digit < value;
  if (contract === "DIGITMATCH") return digit === value;
  return digit !== value;
}

export function backtest(
  digits: number[],
  contract: ContractType,
  barrier: string | undefined,
  lookback = 20,
): { hits: number; total: number; rate: number } {
  let hits = 0;
  let total = 0;
  for (let i = lookback; i < digits.length; i += 1) {
    const window = digits.slice(i - lookback, i);
    const even = window.filter((digit) => digit % 2 === 0).length / window.length;
    let take = false;
    if (contract === "DIGITEVEN") take = even <= 0.42;
    else if (contract === "DIGITODD") take = even >= 0.58;
    else if (contract === "DIGITDIFF") take = window.filter((digit) => digit === Number(barrier)).length <= 1;
    else if (contract === "DIGITMATCH") take = window[window.length - 1] === Number(barrier);
    else if (contract === "DIGITOVER") take = window.filter((digit) => digit > Number(barrier)).length / window.length <= 0.42;
    else take = window.filter((digit) => digit < Number(barrier)).length / window.length <= 0.42;
    if (!take) continue;
    total += 1;
    if (wins(contract, barrier, digits[i])) hits += 1;
  }
  return { hits, total, rate: total ? hits / total : 0 };
}

function breakEven(payout: number, stake: number): number {
  if (!(payout > 0) || !(stake > 0)) return 0.53;
  return stake / payout;
}

export function buildSignals(digits: number[], payouts: Partial<Record<string, number>>, stake: number): Signal[] {
  const view = snapshot(digits, Math.min(100, digits.length));
  const sample = digits.length;
  const signals: Signal[] = [];

  const push = (
    contractType: ContractType,
    label: string,
    reason: string,
    barrier: string | undefined,
    payoutKey: string,
    theoretical: number,
  ) => {
    const test = backtest(digits.slice(-240), contractType, barrier);
    const payout = payouts[payoutKey] ?? stake / theoretical;
    const be = breakEven(payout, stake);
    const hitRate = test.total >= 8 ? test.rate : theoretical;
    const edge = hitRate - be;
    const score = Math.max(0, Math.min(99, Math.round(50 + edge * 180 + Math.min(test.total, 30))));
    const ready =
      sample >= 80 &&
      test.total >= 8 &&
      hitRate > be + 0.015 &&
      score >= 62 &&
      contractType !== "DIGITMATCH";
    signals.push({
      id: `${contractType}-${barrier ?? "x"}`,
      contractType,
      barrier,
      label,
      score,
      hitRate,
      breakEven: be,
      sample: test.total,
      reason,
      ready,
    });
  };

  if (view.even <= 0.46 || (view.last !== null && view.last % 2 === 1 && view.parityStreak >= 4)) {
    push(
      "DIGITEVEN",
      "Par",
      `En los últimos ${view.digits.length} ticks, Par salió ${(view.even * 100).toFixed(1)}%. La racha impar actual es ${view.last !== null && view.last % 2 === 1 ? view.parityStreak : 0}.`,
      undefined,
      "DIGITEVEN",
      0.5,
    );
  }
  if (view.odd <= 0.46 || (view.last !== null && view.last % 2 === 0 && view.parityStreak >= 4)) {
    push(
      "DIGITODD",
      "Impar",
      `En los últimos ${view.digits.length} ticks, Impar salió ${(view.odd * 100).toFixed(1)}%. La racha par actual es ${view.last !== null && view.last % 2 === 0 ? view.parityStreak : 0}.`,
      undefined,
      "DIGITODD",
      0.5,
    );
  }

  const overBarrier = 2;
  const underBarrier = 7;
  push(
    "DIGITOVER",
    `Over ${overBarrier}`,
    `Over ${overBarrier} gana si el último dígito es mayor que ${overBarrier}.`,
    String(overBarrier),
    `DIGITOVER-${overBarrier}`,
    0.7,
  );
  push(
    "DIGITUNDER",
    `Under ${underBarrier}`,
    `Under ${underBarrier} gana si el último dígito es menor que ${underBarrier}.`,
    String(underBarrier),
    `DIGITUNDER-${underBarrier}`,
    0.7,
  );
  push(
    "DIGITDIFF",
    `Differs ${view.hottest}`,
    `Differs ${view.hottest} gana si el último dígito no es ${view.hottest}, el más repetido ahora.`,
    String(view.hottest),
    `DIGITDIFF-${view.hottest}`,
    0.9,
  );
  push(
    "DIGITMATCH",
    `Matches ${view.coldest}`,
    `Matches ${view.coldest} solo gana si sale exactamente ${view.coldest}. El pago es alto y el acierto teórico es 10%.`,
    String(view.coldest),
    `DIGITMATCH-${view.coldest}`,
    0.1,
  );

  return signals.sort((a, b) => Number(b.ready) - Number(a.ready) || b.score - a.score);
}

export function contractLabel(contract: ContractType, barrier?: string): string {
  if (contract === "DIGITEVEN") return "Par";
  if (contract === "DIGITODD") return "Impar";
  if (contract === "DIGITOVER") return `Over ${barrier}`;
  if (contract === "DIGITUNDER") return `Under ${barrier}`;
  if (contract === "DIGITMATCH") return `Matches ${barrier}`;
  return `Differs ${barrier}`;
}
