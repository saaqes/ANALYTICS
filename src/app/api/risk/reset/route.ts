import { z } from "zod";
import { authed, ApiError } from "@/lib/server/http";
import { sessions } from "@/lib/server/deriv/session";
import { resetRiskSession } from "@/lib/server/risk/service";
import { query } from "@/lib/server/db";

/** Reinicio de contadores: solo por acción explícita del usuario y sin contratos pendientes. */
export const POST = authed(
  { name: "risk.reset", limit: 10, schema: z.object({ confirm: z.literal(true) }) },
  async ({ user, ip }) => {
    const s = await sessions().get(user.id);
    if (!s?.activeAccount) throw new ApiError(409, "NotConnected", "No hay cuenta activa");
    const pending = await query(`SELECT 1 FROM trades WHERE user_id=$1 AND account_id=$2 AND status IN ('open','pending') LIMIT 1`, [user.id, s.activeAccount.account_id]);
    if (pending.length) throw new ApiError(409, "OpenContracts", "Hay contratos abiertos o sin confirmar. Espera a su resolución.");
    const rs = await resetRiskSession(user.id, s.activeAccount.account_id, ip);
    return { ok: true, sessionId: rs.id };
  },
);
