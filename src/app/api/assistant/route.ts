import { z } from "zod";
import { authed } from "@/lib/server/http";
import { handleMessage } from "@/lib/server/ai/assistant";
import { query } from "@/lib/server/db";
import { latestPending } from "@/lib/server/ai/tools";

const schema = z.object({
  text: z.string().min(1).max(1000),
  source: z.enum(["voice", "text"]),
  confidence: z.number().min(0).max(1).optional(),
});

export const POST = authed({ name: "assistant", limit: 30, schema }, async ({ user, body, ip }) =>
  handleMessage({ userId: user.id, text: body.text, source: body.source, confidence: body.confidence, ip }),
);

export const GET = authed({ name: "assistant.history", limit: 60 }, async ({ user }) => {
  const messages = await query(
    `SELECT id, role, content, created_at FROM (SELECT * FROM chat_messages WHERE user_id=$1 ORDER BY id DESC LIMIT 50) t ORDER BY id`,
    [user.id],
  );
  const p = await latestPending(user.id);
  return { messages, pending: p ? { id: p.id, summary: p.summary } : null };
});
