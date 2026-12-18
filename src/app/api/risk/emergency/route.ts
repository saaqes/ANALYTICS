import { authed } from "@/lib/server/http";
import { sessions } from "@/lib/server/deriv/session";
import { haltSession } from "@/lib/server/risk/service";
import { autoEngine } from "@/lib/server/auto/engine";
import { cancelPending } from "@/lib/server/ai/tools";
import { audit } from "@/lib/server/audit";

/**
 * Parada de emergencia: bloquea nuevas entradas y detiene el modo automático.
 * Los contratos ya comprados siguen supervisándose hasta su liquidación (no se pueden garantizar cancelaciones).
 */
export const POST = authed({ name: "risk.emergency", limit: 30 }, async ({ user, ip }) => {
  await autoEngine().emergency(user.id);
  await cancelPending(user.id);
  const s = await sessions().get(user.id);
  if (s?.activeAccount) await haltSession(user.id, s.activeAccount.account_id, "Parada de emergencia activada por el usuario");
  await audit(user.id, "risk.emergency", {}, ip);
  return { ok: true, openContracts: s ? s.open.size : 0 };
});
