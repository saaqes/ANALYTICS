/**
 * Catálogo de tipos de operación de ANALYTICS y su traducción a la API de Deriv.
 * La disponibilidad real se obtiene SIEMPRE de `contracts_for` para el mercado elegido.
 */

export type TradeKind =
  | "MATCHES" | "DIFFERS" | "EVEN" | "ODD" | "OVER" | "UNDER"
  | "RISE" | "FALL" | "HIGHER" | "LOWER" | "TOUCH" | "NOTOUCH";

export interface TradeKindInfo {
  kind: TradeKind;
  label: string;
  /** Tipos de contrato de Deriv aceptables, en orden de preferencia. */
  derivTypes: string[];
  needsDigit: boolean;
  needsBarrier: boolean;
  /** Dígitos válidos (si needsDigit). */
  digitRange?: [number, number];
  group: "digits" | "updown" | "highlow" | "touch";
  /** Color semántico para botones. */
  tone: "up" | "down" | "neutral";
}

export const TRADE_KINDS: Record<TradeKind, TradeKindInfo> = {
  MATCHES: { kind: "MATCHES", label: "Matches", derivTypes: ["DIGITMATCH"], needsDigit: true, needsBarrier: false, digitRange: [0, 9], group: "digits", tone: "neutral" },
  DIFFERS: { kind: "DIFFERS", label: "Differs", derivTypes: ["DIGITDIFF"], needsDigit: true, needsBarrier: false, digitRange: [0, 9], group: "digits", tone: "neutral" },
  EVEN: { kind: "EVEN", label: "Even", derivTypes: ["DIGITEVEN"], needsDigit: false, needsBarrier: false, group: "digits", tone: "up" },
  ODD: { kind: "ODD", label: "Odd", derivTypes: ["DIGITODD"], needsDigit: false, needsBarrier: false, group: "digits", tone: "down" },
  OVER: { kind: "OVER", label: "Over", derivTypes: ["DIGITOVER"], needsDigit: true, needsBarrier: false, digitRange: [0, 8], group: "digits", tone: "up" },
  UNDER: { kind: "UNDER", label: "Under", derivTypes: ["DIGITUNDER"], needsDigit: true, needsBarrier: false, digitRange: [1, 9], group: "digits", tone: "down" },
  RISE: { kind: "RISE", label: "Rise", derivTypes: ["CALL"], needsDigit: false, needsBarrier: false, group: "updown", tone: "up" },
  FALL: { kind: "FALL", label: "Fall", derivTypes: ["PUT"], needsDigit: false, needsBarrier: false, group: "updown", tone: "down" },
  HIGHER: { kind: "HIGHER", label: "Higher", derivTypes: ["HIGHER", "CALL"], needsDigit: false, needsBarrier: true, group: "highlow", tone: "up" },
  LOWER: { kind: "LOWER", label: "Lower", derivTypes: ["LOWER", "PUT"], needsDigit: false, needsBarrier: true, group: "highlow", tone: "down" },
  TOUCH: { kind: "TOUCH", label: "Touch", derivTypes: ["ONETOUCH"], needsDigit: false, needsBarrier: true, group: "touch", tone: "up" },
  NOTOUCH: { kind: "NOTOUCH", label: "No Touch", derivTypes: ["NOTOUCH"], needsDigit: false, needsBarrier: true, group: "touch", tone: "down" },
};

export const ALL_KINDS = Object.keys(TRADE_KINDS) as TradeKind[];

export interface ContractsForEntry {
  contract_type: string;
  contract_category: string;
  barriers: number;
  barrier?: string | null;
  min_contract_duration: string;
  max_contract_duration: string;
  expiry_type: string;
  last_digit_range?: number[];
  min_stake?: number | null;
  max_stake?: number | null;
}

export interface DurationSpec {
  value: number;
  unit: "t" | "s" | "m" | "h" | "d";
}

export interface KindAvailability {
  kind: TradeKind;
  derivType: string;
  minDuration: DurationSpec | null;
  maxDuration: DurationSpec | null;
  defaultBarrier: string | null;
  units: DurationSpec["unit"][];
  minStake: number | null;
  maxStake: number | null;
}

const UNIT_SECONDS: Record<DurationSpec["unit"], number> = { t: 0, s: 1, m: 60, h: 3600, d: 86400 };

export function parseDuration(s: string | undefined | null): DurationSpec | null {
  if (!s) return null;
  const m = /^(\d+)([tsmhd])$/.exec(s.trim());
  if (!m) return null;
  return { value: Number(m[1]), unit: m[2] as DurationSpec["unit"] };
}

function isBarrierMatch(info: TradeKindInfo, e: ContractsForEntry): boolean {
  if (info.kind === "RISE" || info.kind === "FALL") {
    // Rise/Fall: contrato sin barrera (o barrera = spot)
    return e.barriers === 0 || (e.contract_category === "callput" && !e.barrier);
  }
  if ((info.kind === "HIGHER" || info.kind === "LOWER") && (e.contract_type === "CALL" || e.contract_type === "PUT")) {
    return e.barriers === 1 && Boolean(e.barrier);
  }
  return true;
}

/** Deriva, a partir de `contracts_for`, qué operaciones admite el mercado y con qué duraciones. */
export function availableKinds(entries: ContractsForEntry[]): KindAvailability[] {
  const out: KindAvailability[] = [];
  for (const kind of ALL_KINDS) {
    const info = TRADE_KINDS[kind];
    let matches: ContractsForEntry[] = [];
    let derivType = "";
    for (const dt of info.derivTypes) {
      matches = entries.filter((e) => e.contract_type === dt && isBarrierMatch(info, e));
      if (matches.length) {
        derivType = dt;
        break;
      }
    }
    if (!matches.length) continue;
    const units = new Set<DurationSpec["unit"]>();
    let min: DurationSpec | null = null;
    let max: DurationSpec | null = null;
    const toComparable = (d: DurationSpec) => (d.unit === "t" ? d.value / 1000 : d.value * UNIT_SECONDS[d.unit]);
    const ORDER = ["s", "m", "h", "d"] as const;
    for (const m of matches) {
      const a = parseDuration(m.min_contract_duration);
      const b = parseDuration(m.max_contract_duration);
      if (a) {
        units.add(a.unit);
        if (!min || toComparable(a) < toComparable(min)) min = a;
      }
      if (b && (!max || toComparable(b) > toComparable(max))) max = b;
      // Un rango en tiempo (p.ej. 15s → 365d) admite también las unidades intermedias.
      if (a && b && a.unit !== "t" && b.unit !== "t") {
        for (const u of ORDER) if (UNIT_SECONDS[u] >= UNIT_SECONDS[a.unit] && UNIT_SECONDS[u] <= UNIT_SECONDS[b.unit]) units.add(u);
      }
    }
    const withBarrier = matches.find((m) => m.barrier);
    out.push({
      kind,
      derivType,
      minDuration: min,
      maxDuration: max,
      defaultBarrier: info.needsBarrier ? (withBarrier?.barrier ?? null) : null,
      units: [...units],
      minStake: matches.find((m) => m.min_stake != null)?.min_stake ?? null,
      maxStake: matches.find((m) => m.max_stake != null)?.max_stake ?? null,
    });
  }
  return out;
}

/** Probabilidad teórica bajo distribución uniforme de dígitos (no es una predicción). */
export function theoreticalProbability(kind: TradeKind, digit?: number): number | null {
  switch (kind) {
    case "MATCHES": return 0.1;
    case "DIFFERS": return 0.9;
    case "EVEN":
    case "ODD": return 0.5;
    case "OVER": return digit == null ? null : (9 - digit) / 10;
    case "UNDER": return digit == null ? null : digit / 10;
    default: return null;
  }
}

/** Probabilidad mínima de acierto para no perder dinero en promedio: stake / payout. */
export function breakEvenProbability(stake: number, payout: number): number | null {
  if (!(stake > 0) || !(payout > 0)) return null;
  return stake / payout;
}

/** Determina si un dígito gana para un contrato de dígitos. */
export function digitWins(kind: TradeKind, lastDigit: number, selected?: number): boolean | null {
  switch (kind) {
    case "MATCHES": return lastDigit === selected;
    case "DIFFERS": return lastDigit !== selected;
    case "EVEN": return lastDigit % 2 === 0;
    case "ODD": return lastDigit % 2 === 1;
    case "OVER": return selected == null ? null : lastDigit > selected;
    case "UNDER": return selected == null ? null : lastDigit < selected;
    default: return null;
  }
}

export interface TradeParams {
  symbol: string;
  kind: TradeKind;
  stake: number;
  currency: string;
  duration: number;
  durationUnit: DurationSpec["unit"];
  digit?: number;
  barrier?: string;
}

export function validateTradeParams(p: TradeParams, avail?: KindAvailability): string | null {
  const info = TRADE_KINDS[p.kind];
  if (!info) return "Tipo de operación desconocido";
  if (!(p.stake > 0)) return "El importe debe ser mayor que cero";
  if (!Number.isInteger(p.duration) || p.duration <= 0) return "Duración inválida";
  if (info.needsDigit) {
    if (p.digit == null || !Number.isInteger(p.digit)) return `${info.label} requiere un dígito`;
    const [lo, hi] = info.digitRange!;
    if (p.digit < lo || p.digit > hi) return `${info.label} admite dígitos entre ${lo} y ${hi}`;
  }
  if (info.needsBarrier && !p.barrier) return `${info.label} requiere una barrera`;
  if (avail) {
    if (avail.units.length && !avail.units.includes(p.durationUnit)) return `Unidad de duración no admitida (${avail.units.join(", ")})`;
    if (avail.minDuration && avail.minDuration.unit === p.durationUnit && p.duration < avail.minDuration.value)
      return `Duración mínima: ${avail.minDuration.value}${avail.minDuration.unit}`;
    if (avail.maxDuration && avail.maxDuration.unit === p.durationUnit && p.duration > avail.maxDuration.value)
      return `Duración máxima: ${avail.maxDuration.value}${avail.maxDuration.unit}`;
  }
  return null;
}

/** Construye la solicitud `proposal` de la API de Deriv. */
export function buildProposal(p: TradeParams, derivType?: string): Record<string, unknown> {
  const info = TRADE_KINDS[p.kind];
  const req: Record<string, unknown> = {
    proposal: 1,
    amount: Math.round(p.stake * 100) / 100,
    basis: "stake",
    contract_type: derivType ?? info.derivTypes[0],
    currency: p.currency,
    duration: p.duration,
    duration_unit: p.durationUnit,
    underlying_symbol: p.symbol,
  };
  if (info.needsDigit) req.barrier = String(p.digit);
  if (info.needsBarrier && p.barrier) req.barrier = p.barrier;
  return req;
}

export const KIND_ALIASES: Record<string, TradeKind> = {
  matches: "MATCHES", match: "MATCHES", coincide: "MATCHES", iguala: "MATCHES",
  differs: "DIFFERS", differ: "DIFFERS", difiere: "DIFFERS", diferente: "DIFFERS",
  even: "EVEN", par: "EVEN", pares: "EVEN",
  odd: "ODD", impar: "ODD", impares: "ODD",
  over: "OVER", encima: "OVER", mayor: "OVER", sobre: "OVER",
  under: "UNDER", debajo: "UNDER", menor: "UNDER", bajo: "UNDER",
  rise: "RISE", sube: "RISE", subida: "RISE", call: "RISE",
  fall: "FALL", baja: "FALL", bajada: "FALL", cae: "FALL", put: "FALL",
  higher: "HIGHER", lower: "LOWER",
  touch: "TOUCH", toca: "TOUCH", "no touch": "NOTOUCH", notouch: "NOTOUCH", "no toca": "NOTOUCH",
};
