/** Utilidades de sesión sin dependencias de Next.js (las usa también el servidor WebSocket). */
import { one } from "./db";
import { sha256 } from "./crypto";

export const SESSION_COOKIE = "analytics_session";

export interface SessionUser {
  id: string;
  email: string;
  name: string;
}

export async function userFromToken(token: string | undefined | null): Promise<SessionUser | null> {
  if (!token) return null;
  return one<SessionUser>(
    `SELECT u.id, u.email, u.name FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > now()`,
    [sha256(token)],
  );
}

/** Lee el token de sesión desde la cabecera Cookie (para el servidor WebSocket). */
export function tokenFromCookieHeader(cookieHeader: string | undefined): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === SESSION_COOKIE) return decodeURIComponent(v.join("="));
  }
  return null;
}
