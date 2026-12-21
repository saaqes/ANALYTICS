/**
 * Estrategias disponibles para el modo automático y el backtesting.
 * Cada estrategia recibe solo información pasada (sin mirar el futuro) y devuelve
 * una entrada o null (no operar). Ninguna aumenta el importe tras pérdidas.
 */
import type { TradeKind } from "../shared/contracts";
import { runNeuralEngine, type Candidate } from "./neural";
import { binomialTest } from "./stats";

export type StrategyId = "neural" | "parity_bias" | "differs_last" | "fixed" | "random";

export interface StrategyParams {
  /** Para "fixed": contrato fijo */
  kind?: TradeKind;
  digit?: number;
  /** Ventana de observación */
  lookback?: number;
  /** Nivel de significación para estrategias con prueba estadística */
  alpha?: number;
  /** Pago/importe de referencia (de una cotización real) para el motor neural */
  payouts?: Record<string, number>;
  seed?: number;
}

export interface StrategyInfo {
  id: StrategyId;
  name: string;
  description: string;
  uses: TradeKind[];
}

export const STRATEGIES: StrategyInfo[] = [
  { id: "neural", name: "Neural Engine", description: "Opera solo cuando el motor valida una ventaja fuera de muestra.", uses: ["EVEN", "ODD", "OVER", "UNDER", "MATCHES", "DIFFERS"] },
  { id: "parity_bias", name: "Sesgo par/impar", description: "Elige la paridad dominante solo si la prueba binomial es significativa.", uses: ["EVEN", "ODD"] },
  { id: "differs_last", name: "Differs al último dígito", description: "Differs sobre el último dígito observado.", uses: ["DIFFERS"] },
  { id: "fixed", name: "Contrato fijo", description: "Siempre el mismo contrato configurado (útil como referencia).", uses: ["EVEN", "ODD", "OVER", "UNDER", "MATCHES", "DIFFERS"] },
  { id: "random", name: "Aleatoria (referencia)", description: "Línea base: Even/Odd al azar.", uses: ["EVEN", "ODD"] },
];

export type Decision = Candidate | null;

export function makeStrategy(id: StrategyId, params: StrategyParams = {}): (digits: number[]) => Decision {
  const lookback = params.lookback ?? 200;
  switch (id) {
    case "fixed":
      return () => (params.kind ? { kind: params.kind, digit: params.digit } : null);
    case "differs_last":
      return (d) => (d.length ? { kind: "DIFFERS", digit: d[d.length - 1]! } : null);
    case "parity_bias":
      return (d) => {
        const w = d.slice(-lookback);
        if (w.length < 50) return null;
        const even = w.filter((x) => x % 2 === 0).length;
        if (binomialTest(even, w.length, 0.5) >= (params.alpha ?? 0.01)) return null;
        return { kind: even > w.length / 2 ? "EVEN" : "ODD" };
      };
    case "random": {
      let s = (params.seed ?? 1) >>> 0;
      return () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return { kind: s & 0x10000 ? "EVEN" : "ODD" };
      };
    }
    case "neural": {
      let cache: { at: number; dec: Decision } | null = null;
      return (d) => {
        // Re-entrena cada 500 ticks para que el coste sea razonable
        if (cache && d.length - cache.at < 500) return cache.dec;
        const rep = runNeuralEngine("bt", d.slice(-Math.max(lookback, 1000)), { payouts: params.payouts });
        const dec = rep.decision.trade && rep.decision.candidate ? { kind: rep.decision.candidate.kind, digit: rep.decision.candidate.digit } : null;
        cache = { at: d.length, dec };
        return dec;
      };
    }
  }
}
