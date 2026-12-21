import { authed, ApiError } from "@/lib/server/http";
import { sessions } from "@/lib/server/deriv/session";

export const GET = authed({ name: "deriv.accounts", limit: 30 }, async ({ user }) => {
  const s = await sessions().get(user.id);
  if (!s) throw new ApiError(409, "NotConnected", "Conecta tu cuenta de Deriv");
  const accounts = await s.refreshAccounts();
  return { accounts, activeAccountId: s.activeAccount?.account_id ?? null };
});
