import { authed } from "@/lib/server/http";
import { quote } from "@/lib/server/trading/service";
import { tradeInputSchema } from "@/lib/shared/schemas";

export const POST = authed({ name: "quote", limit: 60, schema: tradeInputSchema }, async ({ user, body }) => quote(user.id, body));
