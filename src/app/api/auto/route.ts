import { z } from "zod";
import { authed, ApiError } from "@/lib/server/http";
import { autoEngine } from "@/lib/server/auto/engine";
import { autoConfigSchema } from "@/lib/shared/auto";
import { query } from "@/lib/server/db";

export const GET = authed({ name: "auto", limit: 120 }, async ({ user }) => ({
  run: autoEngine().status(user.id),
  recent: await query(
    `SELECT r.id, r.status, r.started_at, r.ended_at, r.stop_reason, r.config,
            (SELECT count(*) FROM trades t WHERE t.auto_run_id = r.id) trades,
            (SELECT coalesce(sum(profit),0) FROM trades t WHERE t.auto_run_id = r.id AND t.status IN ('won','lost','sold')) net
     FROM auto_runs r WHERE r.user_id=$1 ORDER BY r.started_at DESC LIMIT 10`,
    [user.id],
  ),
}));

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start"), config: autoConfigSchema }),
  z.object({ action: z.literal("pause") }),
  z.object({ action: z.literal("resume") }),
  z.object({ action: z.literal("stop") }),
]);

export const POST = authed({ name: "auto.action", limit: 30, schema }, async ({ user, body, ip }) => {
  const e = autoEngine();
  switch (body.action) {
    case "start":
      return { run: await e.start(user.id, body.config, ip) };
    case "pause":
      return { run: await e.pause(user.id) };
    case "resume":
      return { run: await e.resume(user.id) };
    case "stop":
      return { run: await e.stop(user.id) };
  }
  throw new ApiError(400, "ValidationError", "Acción desconocida");
});
