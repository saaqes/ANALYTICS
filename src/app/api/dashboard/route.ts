import { authed } from "@/lib/server/http";
import { one, query } from "@/lib/server/db";
import { sessions } from "@/lib/server/deriv/session";
import { getActiveRiskSession, getRiskSettings, toState } from "@/lib/server/risk/service";
import { remainingLossBudget } from "@/lib/shared/risk";
import { autoEngine } from "@/lib/server/auto/engine";

export const GET = authed({ name: "dashboard", limit: 120 }, async ({ user }) => {
  const s = await sessions().get(user.id);
  const acc = s?.activeAccount ?? null;
  if (!s || !acc) return { connected: false, auto: autoEngine().status(user.id) };
  const rs = await getActiveRiskSession(user.id, acc.account_id);
  const st = toState(rs);
  const settings = await getRiskSettings(user.id);
  const agg = await one<{ staked: string | null; active: string }>(
    `SELECT sum(coalesce(buy_price, stake)) FILTER (WHERE status IN ('won','lost','sold')) staked,
            count(*) FILTER (WHERE status IN ('open','pending')) active
     FROM trades WHERE risk_session_id=$1`,
    [rs.id],
  );
  const last = await one(
    `SELECT contract_id, symbol, contract_type, stake, status, profit, method, created_at FROM trades
     WHERE user_id=$1 AND account_id=$2 ORDER BY created_at DESC LIMIT 1`,
    [user.id, acc.account_id],
  );
  const open = await query(
    `SELECT id, contract_id, symbol, contract_type, stake, payout, entry_spot, barrier, purchase_time, method, status FROM trades
     WHERE user_id=$1 AND account_id=$2 AND status IN ('open','pending') ORDER BY created_at DESC`,
    [user.id, acc.account_id],
  );
  const staked = Number(agg?.staked ?? 0);
  const net = st.grossProfit - st.grossLoss;
  return {
    connected: true,
    status: s.status,
    account: { id: acc.account_id, type: acc.account_type, currency: acc.currency },
    balance: s.balance,
    session: {
      id: rs.id,
      startedAt: rs.started_at,
      profit: st.grossProfit,
      loss: st.grossLoss,
      net,
      returnPct: staked ? net / staked : null,
      wins: st.wins,
      losses: st.losses,
      hitRate: st.wins + st.losses ? st.wins / (st.wins + st.losses) : null,
      halted: st.halted,
      haltReason: st.haltReason,
      activeContracts: Number(agg?.active ?? 0),
    },
    remaining: remainingLossBudget(settings, st),
    settings,
    lastTrade: last,
    open,
    auto: autoEngine().status(user.id),
  };
});
