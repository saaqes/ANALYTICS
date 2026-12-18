import { z } from "zod";
import { authed } from "@/lib/server/http";
import { execute } from "@/lib/server/trading/service";
import { tradeInputSchema } from "@/lib/shared/schemas";

const schema = z.object({
  params: tradeInputSchema,
  idempotencyKey: z.string().uuid(),
  expectedAccountId: z.string().min(1).max(64),
});

/** Modo manual: un contrato por instrucción confirmada. */
export const POST = authed({ name: "buy", limit: 30, schema }, async ({ user, body, ip }) =>
  execute(user.id, { params: body.params, method: "manual", idempotencyKey: `manual:${body.idempotencyKey}`, expectedAccountId: body.expectedAccountId, ip }),
);
