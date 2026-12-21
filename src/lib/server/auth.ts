import { cookies, headers } from "next/headers";
import { query } from "./db";
import { SESSION_COOKIE, userFromToken, type SessionUser } from "./sessionToken";

export { SESSION_COOKIE, userFromToken, tokenFromCookieHeader, type SessionUser } from "./sessionToken";
import { randomToken, sha256 } from "./crypto";
import { env } from "./env";

const SESSION_DAYS = 14;


export async function createSession(userId: string): Promise<void> {
  const token = randomToken(32);
  const h = await headers();
  await query(
    `INSERT INTO sessions (token_hash, user_id, expires_at, user_agent, ip)
     VALUES ($1, $2, now() + ($3 || ' days')::interval, $4, $5)`,
    [sha256(token), userId, String(SESSION_DAYS), h.get("user-agent")?.slice(0, 300) ?? null, clientIpFrom(h)],
  );
  const c = await cookies();
  c.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: env().NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_DAYS * 86400,
  });
}

export async function destroySession(): Promise<void> {
  const c = await cookies();
  const token = c.get(SESSION_COOKIE)?.value;
  if (token) await query(`DELETE FROM sessions WHERE token_hash = $1`, [sha256(token)]);
  c.delete(SESSION_COOKIE);
}

export async function currentUser(): Promise<SessionUser | null> {
  const c = await cookies();
  return userFromToken(c.get(SESSION_COOKIE)?.value);
}

export function clientIpFrom(h: Headers): string | null {
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || null;
}

