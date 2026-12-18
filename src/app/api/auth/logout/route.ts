import { destroySession } from "@/lib/server/auth";
import { assertSameOrigin, errorResponse, json } from "@/lib/server/http";

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    await destroySession();
    return json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
