import { z } from "zod";
import { headers } from "next/headers";
import { one } from "@/lib/server/db";
import { verifyPassword } from "@/lib/server/crypto";
import { createSession, clientIpFrom } from "@/lib/server/auth";
import { ApiError, assertSameOrigin, errorResponse, json } from "@/lib/server/http";
import { rateLimit } from "@/lib/server/rateLimit";
import { audit } from "@/lib/server/audit";

const schema = z.object({ email: z.string().email().transform((s) => s.toLowerCase().trim()), password: z.string().min(1).max(200) });

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const ip = clientIpFrom(await headers());
    const parsed = schema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new ApiError(400, "ValidationError", "Datos inválidos");
    const { email, password } = parsed.data;
    if (!rateLimit(`login:${ip}`, 20, 15 * 60_000).ok || !rateLimit(`login:${email}`, 8, 15 * 60_000).ok)
      throw new ApiError(429, "RateLimit", "Demasiados intentos. Espera unos minutos.");
    const u = await one<{ id: string; password_hash: string }>(`SELECT id, password_hash FROM users WHERE email=$1`, [email]);
    if (!u || !(await verifyPassword(password, u.password_hash))) {
      await audit(u?.id ?? null, "auth.login.failed", { email }, ip);
      throw new ApiError(401, "InvalidCredentials", "Correo o contraseña incorrectos");
    }
    await createSession(u.id);
    await audit(u.id, "auth.login", {}, ip);
    return json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
