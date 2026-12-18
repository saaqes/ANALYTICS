import { authed } from "@/lib/server/http";
import { one, query } from "@/lib/server/db";
import { derivConfigured, env } from "@/lib/server/env";
import { sessions } from "@/lib/server/deriv/session";

export const GET = authed({ name: "me", limit: 120 }, async ({ user }) => {
  const conn = await one<{ token_expires_at: Date; scopes: string }>(`SELECT token_expires_at, scopes FROM deriv_connections WHERE user_id=$1`, [user.id]);
  const settings = await one<{ active_account_id: string | null; real_trading_enabled: boolean; preferences: Record<string, unknown> }>(
    `SELECT active_account_id, real_trading_enabled, preferences FROM user_settings WHERE user_id=$1`, [user.id]);
  const accounts = await query(`SELECT account_id, account_type, currency, status, balance FROM deriv_accounts WHERE user_id=$1 ORDER BY account_type, account_id`, [user.id]);
  const s = await sessions().get(user.id);
  return {
    user,
    deriv: {
      configured: derivConfigured(),
      connected: Boolean(conn),
      expiresAt: conn?.token_expires_at ?? null,
      expired: conn ? conn.token_expires_at.getTime() < Date.now() : false,
      status: s?.status ?? "closed",
      activeAccountId: s?.activeAccount?.account_id ?? settings?.active_account_id ?? null,
      balance: s?.balance ?? null,
      accounts,
    },
    settings: {
      realTradingEnabled: settings?.real_trading_enabled ?? false,
      realTradingAllowedByServer: env().ALLOW_REAL_TRADING === "true",
      preferences: settings?.preferences ?? {},
    },
    assistant: { llm: Boolean(env().OPENAI_API_KEY), transcription: Boolean(env().OPENAI_API_KEY) },
  };
});
