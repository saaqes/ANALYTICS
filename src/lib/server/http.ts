import { NextResponse } from "next/server";
import { headers } from "next/headers";
import type { ZodType } from "zod";
import { currentUser, clientIpFrom, type SessionUser } from "./auth";
import { rateLimit } from "./rateLimit";

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

export function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export function errorResponse(e: unknown) {
  if (e instanceof ApiError) return json({ error: { code: e.code, message: e.message, details: e.details } }, e.status);
  // Errores reales de Deriv y bloqueos del Risk Shield se muestran tal cual al usuario.
  // (se comparan por nombre: el servidor WebSocket y las rutas de Next pueden cargar instancias distintas del módulo)
  const named = e as { name?: string; code?: string; message?: string };
  if (named?.name === "TradeError") return json({ error: { code: named.code, message: named.message } }, 409);
  if (named?.name === "DerivApiError") return json({ error: { code: named.code, message: named.message, source: "deriv" } }, 502);
  console.error("[api] unexpected", e);
  return json({ error: { code: "InternalError", message: "Error interno del servidor" } }, 500);
}

interface HandlerCtx<B> {
  user: SessionUser;
  body: B;
  ip: string | null;
  req: Request;
}

/**
 * Envoltorio para rutas autenticadas: sesión, rate limit, validación zod y CSRF
 * (las mutaciones exigen Origin igual al host).
 */
export function authed<B = undefined>(
  opts: { schema?: ZodType<B>; limit?: number; windowMs?: number; name: string },
  fn: (ctx: HandlerCtx<B>, params: Record<string, string>) => Promise<Response | unknown>,
) {
  return async (req: Request, routeCtx?: { params?: Promise<Record<string, string>> }) => {
    try {
      const h = await headers();
      const ip = clientIpFrom(h);
      if (req.method !== "GET" && req.method !== "HEAD") assertSameOrigin(req);
      const user = await currentUser();
      if (!user) throw new ApiError(401, "Unauthorized", "Inicia sesión para continuar");
      const rl = rateLimit(`${opts.name}:${user.id}`, opts.limit ?? 60, opts.windowMs ?? 60_000);
      if (!rl.ok) throw new ApiError(429, "RateLimit", `Demasiadas solicitudes. Reintenta en ${Math.ceil(rl.retryAfterMs / 1000)} s`);
      let body = undefined as B;
      if (opts.schema) {
        const raw = req.method === "GET" ? Object.fromEntries(new URL(req.url).searchParams) : await req.json().catch(() => null);
        const parsed = opts.schema.safeParse(raw);
        if (!parsed.success) throw new ApiError(400, "ValidationError", "Solicitud inválida", parsed.error.issues);
        body = parsed.data;
      }
      const params = (await routeCtx?.params) ?? {};
      const out = await fn({ user, body, ip, req }, params);
      return out instanceof Response ? out : json(out);
    } catch (e) {
      return errorResponse(e);
    }
  };
}

export function assertSameOrigin(req: Request) {
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (!origin || !host) throw new ApiError(403, "Forbidden", "Origen no permitido");
  if (new URL(origin).host !== host) throw new ApiError(403, "Forbidden", "Origen no permitido");
}
