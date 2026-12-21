import { query } from "../db";

export interface TradeFilter {
  from?: string;
  to?: string;
  accountType?: "demo" | "real";
  limit?: number;
}

export async function listTrades(userId: string, f: TradeFilter) {
  const conds = ["user_id = $1"];
  const params: unknown[] = [userId];
  if (f.from) {
    params.push(f.from);
    conds.push(`created_at >= $${params.length}::date`);
  }
  if (f.to) {
    params.push(f.to);
    conds.push(`created_at < ($${params.length}::date + interval '1 day')`);
  }
  if (f.accountType) {
    params.push(f.accountType);
    conds.push(`account_type = $${params.length}`);
  }
  params.push(Math.min(5000, f.limit ?? 500));
  const rows = await query(
    `SELECT id, contract_id, buy_transaction_id, sell_transaction_id, account_id, account_type, symbol, contract_type, stake, currency,
            barrier, duration, duration_unit, payout, buy_price, sell_price, entry_spot, exit_spot, entry_time, exit_time, purchase_time,
            status, profit, method, error_message, created_at
     FROM trades WHERE ${conds.join(" AND ")} ORDER BY created_at DESC LIMIT $${params.length}`,
    params,
  );
  const settled = rows.filter((r: any) => ["won", "lost", "sold"].includes(r.status));
  const wins = settled.filter((r: any) => Number(r.profit) > 0).length;
  const net = settled.reduce((a: number, r: any) => a + Number(r.profit), 0);
  const staked = settled.reduce((a: number, r: any) => a + Number(r.buy_price ?? r.stake), 0);
  const byDay = new Map<string, { day: string; trades: number; wins: number; net: number }>();
  for (const r of settled as any[]) {
    const day = new Date(r.created_at).toISOString().slice(0, 10);
    const d = byDay.get(day) ?? { day, trades: 0, wins: 0, net: 0 };
    d.trades++;
    if (Number(r.profit) > 0) d.wins++;
    d.net = Math.round((d.net + Number(r.profit)) * 100) / 100;
    byDay.set(day, d);
  }
  return {
    trades: rows,
    stats: {
      settled: settled.length,
      wins,
      losses: settled.length - wins,
      hitRate: settled.length ? wins / settled.length : null,
      net: Math.round(net * 100) / 100,
      staked: Math.round(staked * 100) / 100,
      roi: staked ? net / staked : null,
      byDay: [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day)),
    },
  };
}

const CSV_COLS = [
  "created_at", "account_type", "account_id", "contract_id", "buy_transaction_id", "sell_transaction_id", "symbol", "contract_type",
  "barrier", "duration", "duration_unit", "stake", "currency", "buy_price", "payout", "sell_price", "entry_spot", "exit_spot",
  "entry_time", "exit_time", "status", "profit", "method", "error_message",
];

export function csvCell(v: unknown): string {
  if (v == null) return "";
  let s = v instanceof Date ? v.toISOString() : String(v);
  // Protección contra inyección de fórmulas en hojas de cálculo
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s)) s = `'${s}`;
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: Record<string, unknown>[]): string {
  return [CSV_COLS.join(","), ...rows.map((r) => CSV_COLS.map((c) => csvCell(r[c])).join(","))].join("\n");
}
