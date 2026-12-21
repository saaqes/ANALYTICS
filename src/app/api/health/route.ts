import { query } from "@/lib/server/db";
import { market } from "@/lib/server/deriv/market";

export async function GET() {
  let db = false;
  try {
    await query("SELECT 1");
    db = true;
  } catch {}
  return Response.json({ ok: db, db, derivPublic: market().conn.state });
}
