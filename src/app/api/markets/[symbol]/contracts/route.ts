import { authed, ApiError } from "@/lib/server/http";
import { market } from "@/lib/server/deriv/market";
import { availableKinds } from "@/lib/shared/contracts";

export const GET = authed({ name: "contracts", limit: 60 }, async (_ctx, params) => {
  const symbol = params.symbol ?? "";
  if (!/^\w{2,30}$/.test(symbol)) throw new ApiError(400, "ValidationError", "Mercado inválido");
  const entries = await market().contractsFor(symbol);
  return { symbol, kinds: availableKinds(entries) };
});
