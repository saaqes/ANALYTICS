import { env } from "../env";
import { DerivApiError } from "./connection";

export interface DerivAccount {
  account_id: string;
  balance: number;
  currency: string;
  group: string;
  status: "active" | "inactive";
  account_type: "demo" | "real";
}

async function call<T>(path: string, token: string, init: RequestInit = {}): Promise<T> {
  const e = env();
  const res = await fetch(`${e.DERIV_API_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      // La especificación OpenAI marca Deriv-App-ID como requerido; con OAuth el valor es el client_id.
      ...(e.DERIV_CLIENT_ID ? { "Deriv-App-ID": e.DERIV_CLIENT_ID } : {}),
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await res.json().catch(() => null)) as any;
  if (!res.ok) {
    const err = body?.errors?.[0];
    throw new DerivApiError(err?.code ?? `HTTP${res.status}`, err?.message ?? `Deriv respondió ${res.status}`);
  }
  return body as T;
}

export async function listAccounts(token: string): Promise<DerivAccount[]> {
  const body = await call<{ data: DerivAccount[] }>("/trading/v1/options/accounts", token);
  return body.data;
}

/** OTP de un solo uso (válido 120 s). Devuelve la URL WebSocket con el OTP incluido. */
export async function getOtpUrl(token: string, accountId: string): Promise<string> {
  const body = await call<{ data: { url: string } }>(
    `/trading/v1/options/accounts/${encodeURIComponent(accountId)}/otp`,
    token,
    { method: "POST" },
  );
  return body.data.url;
}

export async function exchangeCode(code: string, verifier: string): Promise<{ access_token: string; expires_in: number; scope?: string }> {
  const e = env();
  if (!e.DERIV_CLIENT_ID || !e.DERIV_REDIRECT_URI) throw new DerivApiError("NotConfigured", "Falta DERIV_CLIENT_ID o DERIV_REDIRECT_URI");
  const res = await fetch(e.DERIV_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: e.DERIV_CLIENT_ID,
      code,
      code_verifier: verifier,
      redirect_uri: e.DERIV_REDIRECT_URI,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await res.json().catch(() => null)) as any;
  if (!res.ok || !body?.access_token) {
    throw new DerivApiError(body?.error ?? `HTTP${res.status}`, body?.error_description ?? "Deriv rechazó el intercambio del código");
  }
  return body;
}

export function authorizeUrl(state: string, challenge: string): string {
  const e = env();
  const u = new URL(e.DERIV_AUTH_URL);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("client_id", e.DERIV_CLIENT_ID!);
  u.searchParams.set("redirect_uri", e.DERIV_REDIRECT_URI!);
  u.searchParams.set("scope", e.DERIV_SCOPES);
  u.searchParams.set("state", state);
  u.searchParams.set("code_challenge", challenge);
  u.searchParams.set("code_challenge_method", "S256");
  return u.toString();
}
