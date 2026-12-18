import { z } from "zod";
import { authed } from "@/lib/server/http";
import { listTrades, toCsv } from "@/lib/server/trading/history";
import { audit } from "@/lib/server/audit";

const schema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  accountType: z.enum(["demo", "real"]).optional(),
});

export const GET = authed({ name: "export", limit: 10, schema }, async ({ user, body, ip }) => {
  const { trades } = await listTrades(user.id, { ...body, limit: 5000 });
  await audit(user.id, "trades.export", { count: trades.length }, ip);
  return new Response(toCsv(trades as Record<string, unknown>[]), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="analytics-historial-${new Date().toISOString().slice(0, 10)}.csv"`,
      "Cache-Control": "no-store",
    },
  });
});
