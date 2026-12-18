import { authed } from "@/lib/server/http";
import { sessions } from "@/lib/server/deriv/session";
import { autoEngine } from "@/lib/server/auto/engine";

export const POST = authed({ name: "deriv.disconnect", limit: 10 }, async ({ user }) => {
  await autoEngine().stop(user.id, "Cuenta de Deriv desconectada");
  await sessions().disconnect(user.id);
  return { ok: true };
});
