/**
 * Intérprete determinista de órdenes en español e inglés.
 * Se usa para: (1) detectar confirmaciones/cancelaciones sin depender del modelo de IA,
 * (2) funcionar sin OPENAI_API_KEY, (3) pruebas automatizadas.
 */
import { KIND_ALIASES, type TradeKind } from "./contracts";

export type Intent =
  | "confirm" | "cancel" | "trade" | "analyze" | "least_frequent" | "most_frequent"
  | "switch_demo" | "switch_real" | "today_pnl" | "set_loss_limit" | "stop_all"
  | "history" | "balance" | "unknown";

export interface ParsedCommand {
  intent: Intent;
  kind?: TradeKind;
  stake?: number;
  digit?: number;
  duration?: number;
  durationUnit?: "t" | "s" | "m" | "h" | "d";
  symbolQuery?: string;
  limit?: number;
}

const NUM_WORDS: Record<string, number> = {
  cero: 0, zero: 0, uno: 1, un: 1, una: 1, one: 1, dos: 2, two: 2, tres: 3, three: 3, cuatro: 4, four: 4,
  cinco: 5, five: 5, seis: 6, six: 6, siete: 7, seven: 7, ocho: 8, eight: 8, nueve: 9, nine: 9, diez: 10, ten: 10,
  veinte: 20, twenty: 20, cincuenta: 50, fifty: 50, cien: 100, hundred: 100,
};

export function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[¿?¡!.,;:«»"]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function numTok(tok: string | undefined): number | undefined {
  if (tok == null) return undefined;
  if (/^\d+(\.\d+)?$/.test(tok)) return Number(tok);
  return NUM_WORDS[tok];
}

const CONFIRM_RE = /^(nexora )?(si |yes |ok )?(confirmo|confirmar|confirmado|confirm|i confirm|confirmed)( la operacion| the trade| operacion)?$/;
const CANCEL_RE = /^(nexora )?(no|cancela|cancelar|cancelo|cancel|anula|anular|olvidalo|stop that)( la operacion| it| the trade)?$/;

/** Confirmación explícita: la frase debe ser SOLO la confirmación (evita activaciones por conversaciones ajenas). */
export function isConfirmation(text: string): boolean {
  return CONFIRM_RE.test(normalize(text));
}

export function isCancel(text: string): boolean {
  return CANCEL_RE.test(normalize(text));
}

export function extractSymbolQuery(t: string): string | undefined {
  const m =
    /\b(volatility|volatilidad|vol|v)\s?(\d{2,3})(\s?\(?1s\)?| ?de 1 segundo| 1 segundo| one second)?\b/.exec(t) ||
    /\b(boom|crash|jump|step)( index| indice)?\s?(\d{2,4})?\b/.exec(t);
  if (!m) return undefined;
  if (/^(volatility|volatilidad|vol|v)$/.test(m[1]!)) return `volatility ${m[2]}${m[3] ? " 1s" : ""}`;
  return [m[1], m[3]].filter(Boolean).join(" ");
}

export function parseCommand(text: string): ParsedCommand {
  const t = normalize(text);
  if (isConfirmation(text)) return { intent: "confirm" };
  if (isCancel(text)) return { intent: "cancel" };

  const symbolQuery = extractSymbolQuery(t);

  if (/\b(deten|detener|para|parar|stop|halt)\b.*\b(operaciones|todo|trading|trades|all)\b/.test(t) || /parada de emergencia|emergency stop/.test(t))
    return { intent: "stop_all" };
  if (/\b(cuenta demo|demo account|a demo|modo demo)\b/.test(t) && /\b(cambia|cambiar|switch|usa|usar|pasa)\b/.test(t)) return { intent: "switch_demo" };
  if (/\b(cuenta real|real account|a real)\b/.test(t) && /\b(cambia|cambiar|switch|usa|usar|pasa)\b/.test(t)) return { intent: "switch_real" };
  if (/\b(saldo|balance)\b/.test(t)) return { intent: "balance" };
  if (/\b(historial|history)\b/.test(t)) return { intent: "history" };
  if (/(cuanto|how much).*(ganado|perdido|won|lost|made)|ganancia de hoy|resultado de hoy|today/.test(t)) return { intent: "today_pnl" };

  const lim = /\blimite de (\w+) (operaciones )?(perdidas|perdedoras)|\blimit of (\w+) (losing )?(trades|losses)/.exec(t);
  if (lim) return { intent: "set_loss_limit", limit: numTok(lim[1] ?? lim[4]) };

  if (/menos frecuente|least frequent/.test(t)) return { intent: "least_frequent", symbolQuery };
  if (/mas frecuente|most frequent/.test(t)) return { intent: "most_frequent", symbolQuery };

  // ¿Operación?
  let kind: TradeKind | undefined;
  for (const [alias, k] of Object.entries(KIND_ALIASES).sort((a, b) => b[0].length - a[0].length)) {
    if (new RegExp(`\\b${alias}\\b`).test(t)) {
      kind = k;
      break;
    }
  }
  const tradeVerb = /\b(opera|operacion|haz|hacer|abre|abrir|compra|comprar|realiza|realizar|trade|buy|open|place|entra)\b/.test(t);
  if (kind && (tradeVerb || /\b(dolar|dolares|usd|\$)\b/.test(t))) {
    const stakeM = /(\d+(?:\.\d+)?|\w+) (dolar|dolares|usd|dollars?)\b/.exec(t) || /\$ ?(\d+(?:\.\d+)?)/.exec(t);
    const digitM = /\b(?:al|a|numero|digito|digit|number|to)\s+(?:numero |digito |number )?(\d|cero|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|zero|one|two|three|four|five|six|seven|eight|nine)\b/.exec(t);
    const durM = /(\d+|\w+) (ticks?|segundos?|seconds?|minutos?|minutes?|horas?|hours?)\b/.exec(t);
    const unitOf = (u: string): ParsedCommand["durationUnit"] => (u.startsWith("tick") ? "t" : u.startsWith("seg") || u.startsWith("sec") ? "s" : u.startsWith("min") ? "m" : "h");
    return {
      intent: "trade",
      kind,
      symbolQuery,
      stake: stakeM ? numTok(stakeM[1]) : undefined,
      digit: digitM ? numTok(digitM[1]) : undefined,
      duration: durM ? numTok(durM[1]) : undefined,
      durationUnit: durM ? unitOf(durM[2]!) : undefined,
    };
  }
  if (/\b(analiza|analizar|analyze|analyse|estudia)\b/.test(t)) return { intent: "analyze", symbolQuery };
  return { intent: "unknown", symbolQuery };
}

/** Normaliza nombres hablados ("volatility 75", "boom 1000") contra la lista oficial de active_symbols. */
export function matchSymbol<T extends { underlying_symbol: string; underlying_symbol_name: string }>(query: string, symbols: T[]): T | undefined {
  const q = normalize(query);
  const exact = symbols.find((s) => s.underlying_symbol.toLowerCase() === q.replace(/\s/g, ""));
  if (exact) return exact;
  const nums = q.match(/\d+/g) ?? [];
  const wants1s = /\b1s\b|segundo|second/.test(q);
  const words = q.replace(/\d+|1s/g, " ").split(" ").filter((w) => w.length > 2 && !["index", "indice", "de"].includes(w))
    .map((w) => (w === "volatilidad" ? "volatility" : w));
  const scored = symbols
    .map((s) => {
      const name = normalize(s.underlying_symbol_name);
      let score = 0;
      for (const w of words) if (name.includes(w)) score += 2;
      for (const n of nums) if (new RegExp(`\\b${n}\\b`).test(name)) score += 3;
      const is1s = /\(1s\)|1s/.test(name);
      if (wants1s === is1s) score += 1;
      return { s, score };
    })
    .filter((x) => x.score >= 3)
    .sort((a, b) => b.score - a.score);
  return scored[0]?.s;
}
