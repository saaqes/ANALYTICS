import { NextResponse } from "next/server";
import { currentUser } from "@/lib/server/auth";
import { query } from "@/lib/server/db";
import { pkcePair, randomToken } from "@/lib/server/crypto";
import { derivConfigured, env } from "@/lib/server/env";
import { authorizeUrl } from "@/lib/server/deriv/rest";

/** Inicia OAuth 2.0 (Authorization Code + PKCE). El code_verifier se queda en el servidor. */
export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.redirect(new URL("/login", env().APP_URL));
  if (!derivConfigured()) return NextResponse.redirect(new URL("/ajustes?deriv=not_configured", env().APP_URL));
  const state = randomToken(24);
  const { verifier, challenge } = pkcePair();
  await query(`DELETE FROM oauth_states WHERE created_at < now() - interval '15 minutes'`);
  await query(`INSERT INTO oauth_states (state, user_id, code_verifier) VALUES ($1,$2,$3)`, [state, user.id, verifier]);
  return NextResponse.redirect(authorizeUrl(state, challenge));
}
