import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { currentUser, clientIpFrom } from "@/lib/server/auth";
import { one, query } from "@/lib/server/db";
import { encrypt } from "@/lib/server/crypto";
import { env } from "@/lib/server/env";
import { exchangeCode } from "@/lib/server/deriv/rest";
import { sessions } from "@/lib/server/deriv/session";
import { audit } from "@/lib/server/audit";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const base = env().APP_URL;
  const fail = (reason: string) => NextResponse.redirect(new URL(`/ajustes?deriv=error&reason=${encodeURIComponent(reason)}`, base));
  const user = await currentUser();
  if (!user) return NextResponse.redirect(new URL("/login", base));
  const error = url.searchParams.get("error");
  if (error) return fail(url.searchParams.get("error_description") ?? error);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!code || !state) return fail("Respuesta OAuth incompleta");
  const st = await one<{ user_id: string; code_verifier: string; created_at: Date }>(
    `DELETE FROM oauth_states WHERE state=$1 RETURNING user_id, code_verifier, created_at`, [state]);
  if (!st || st.user_id !== user.id || Date.now() - st.created_at.getTime() > 15 * 60_000) return fail("Estado OAuth inválido o caducado");
  try {
    const tok = await exchangeCode(code, st.code_verifier);
    await query(
      `INSERT INTO deriv_connections (user_id, token_enc, token_expires_at, scopes)
       VALUES ($1,$2, now() + ($3 || ' seconds')::interval, $4)
       ON CONFLICT (user_id) DO UPDATE SET token_enc=EXCLUDED.token_enc, token_expires_at=EXCLUDED.token_expires_at,
         scopes=EXCLUDED.scopes, connected_at=now()`,
      [user.id, encrypt(tok.access_token, env().ENCRYPTION_KEY), String(tok.expires_in ?? 3600), tok.scope ?? env().DERIV_SCOPES],
    );
    await sessions().replace(user.id);
    const s = await sessions().get(user.id);
    await s?.refreshAccounts();
    await audit(user.id, "deriv.connect", { accounts: s?.accounts.length ?? 0 }, clientIpFrom(await headers()));
    return NextResponse.redirect(new URL("/ajustes?deriv=ok", base));
  } catch (e) {
    return fail((e as Error).message);
  }
}
