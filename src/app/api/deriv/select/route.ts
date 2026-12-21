import { z } from "zod";
import { authed, ApiError } from "@/lib/server/http";
import { sessions } from "@/lib/server/deriv/session";
import { autoEngine } from "@/lib/server/auto/engine";
import { audit } from "@/lib/server/audit";

export const POST = authed(
  { name: "deriv.select", limit: 20, schema: z.object({ accountId: z.string().min(1).max(64) }) },
  async ({ user, body, ip }) => {
    const s = await sessions().get(user.id);
    if (!s) throw new ApiError(409, "NotConnected", "Conecta tu cuenta de Deriv");
    await autoEngine().stop(user.id, "Cambio de cuenta");
    await s.activate(body.accountId);
    await audit(user.id, "deriv.account.switch", { accountId: body.accountId }, ip);
    return { ok: true, account: s.activeAccount, balance: s.balance };
  },
);
