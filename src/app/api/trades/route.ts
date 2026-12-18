import { z } from "zod";
import { authed } from "@/lib/server/http";
import { listTrades } from "@/lib/server/trading/history";

const schema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  accountType: z.enum(["demo", "real"]).optional(),
  limit: z.coerce.number().int().min(1).max(5000).optional(),
});

export const GET = authed({ name: "trades", limit: 60, schema }, async ({ user, body }) => listTrades(user.id, body));
