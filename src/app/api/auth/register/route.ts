import { z } from "zod";
import { headers } from "next/headers";
import { one, query } from "@/lib/server/db";
import { hashPassword } from "@/lib/server/crypto";
import { createSession, clientIpFrom } from "@/lib/server/auth";
import { ApiError, assertSameOrigin, errorResponse, json } from "@/lib/server/http";
import { rateLimit } from "@/lib/server/rateLimit";
import { audit } from "@/lib/server/audit";

const schema = z.object({
  email: z.string().email().max(200).transform((s) => s.toLowerCase().trim()),
  name: z.string().min(1).max(80),
  password: z.string().min(10, "Mínimo 10 caracteres").max(200),
});

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const ip = clientIpFrom(await headers());
    if (!rateLimit(`register:${ip}`, 5, 3600_000).ok) throw new ApiError(429, "RateLimit", "Demasiados registros desde esta IP");
    const parsed = schema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new ApiError(400, "ValidationError", parsed.error.issues[0]?.message ?? "Datos inválidos");
    const { email, name, password } = parsed.data;
    if (await one(`SELECT 1 FROM users WHERE email=$1`, [email])) throw new ApiError(409, "Exists", "Ya existe una cuenta con ese correo");
    const user = await one<{ id: string }>(`INSERT INTO users (email, name, password_hash) VALUES ($1,$2,$3) RETURNING id`, [email, name, await hashPassword(password)]);
    await query(`INSERT INTO user_settings (user_id) VALUES ($1) ON CONFLICT DO NOTHING`, [user!.id]);
    await query(`INSERT INTO risk_settings (user_id) VALUES ($1) ON CONFLICT DO NOTHING`, [user!.id]);
    await createSession(user!.id);
    await audit(user!.id, "auth.register", {}, ip);
    return json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
