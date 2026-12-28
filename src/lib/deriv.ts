import type { AccountKind, ContractType, DerivAccount, Tick } from "./types";

const API_BASE = "https://api.derivws.com";
const PUBLIC_WS = "wss://api.derivws.com/trading/v1/options/ws/public";
const AUTH_URL = "https://auth.deriv.com/oauth2/auth";
const TOKEN_URL = "https://auth.deriv.com/oauth2/token";

export class DerivError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

type Pending = {
  resolve: (value: Record<string, unknown>) => void;
  reject: (error: Error) => void;
  timer: number;
};

export class DerivSocket {
  private ws: WebSocket | null = null;
  private reqId = 0;
  private pending = new Map<number, Pending>();
  private listeners = new Set<(message: Record<string, unknown>) => void>();
  private pingTimer: number | null = null;
  status: "closed" | "connecting" | "open" = "closed";
  onStatus?: (status: DerivSocket["status"]) => void;

  async connect(url: string): Promise<void> {
    this.close();
    this.status = "connecting";
    this.onStatus?.(this.status);
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(url);
      this.ws = ws;
      const timer = window.setTimeout(() => {
        reject(new DerivError("Timeout", "Deriv no abrió la conexión a tiempo"));
        ws.close();
      }, 15000);
      ws.onopen = () => {
        window.clearTimeout(timer);
        this.status = "open";
        this.onStatus?.(this.status);
        this.pingTimer = window.setInterval(() => {
          this.send({ ping: 1 }).catch(() => undefined);
        }, 25000);
        resolve();
      };
      ws.onerror = () => {
        window.clearTimeout(timer);
        reject(new DerivError("ConnectionError", "No se pudo conectar con Deriv"));
      };
      ws.onclose = () => {
        this.status = "closed";
        this.onStatus?.(this.status);
        this.failAll(new DerivError("Disconnected", "Se cerró la conexión con Deriv"));
      };
      ws.onmessage = (event) => this.handle(String(event.data));
    });
  }

  onMessage(listener: (message: Record<string, unknown>) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  send(request: Record<string, unknown>, timeoutMs = 20000): Promise<Record<string, unknown>> {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new DerivError("NotConnected", "Sin conexión con Deriv"));
    }
    const req_id = ++this.reqId;
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(req_id);
        reject(new DerivError("Timeout", "Deriv no respondió a tiempo"));
      }, timeoutMs);
      this.pending.set(req_id, { resolve, reject, timer });
      ws.send(JSON.stringify({ ...request, req_id }));
    });
  }

  close(): void {
    if (this.pingTimer) window.clearInterval(this.pingTimer);
    this.pingTimer = null;
    this.failAll(new DerivError("Disconnected", "Conexión cerrada"));
    this.ws?.close();
    this.ws = null;
    this.status = "closed";
  }

  private handle(raw: string): void {
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }
    const reqId = typeof message.req_id === "number" ? message.req_id : undefined;
    if (reqId !== undefined && this.pending.has(reqId)) {
      const pending = this.pending.get(reqId)!;
      window.clearTimeout(pending.timer);
      this.pending.delete(reqId);
      const error = message.error as { code?: string; message?: string } | undefined;
      if (error) pending.reject(new DerivError(error.code ?? "ApiError", error.message ?? "Error de Deriv"));
      else pending.resolve(message);
    }
    for (const listener of this.listeners) listener(message);
  }

  private failAll(error: Error): void {
    for (const pending of this.pending.values()) {
      window.clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }
}

export async function connectPublic(): Promise<DerivSocket> {
  const socket = new DerivSocket();
  await socket.connect(PUBLIC_WS);
  return socket;
}

function authHeaders(token: string, appId: string): HeadersInit {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };
  if (token.startsWith("pat_") || appId) headers["Deriv-App-ID"] = appId;
  return headers;
}

async function rest<T>(path: string, token: string, appId: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      ...authHeaders(token, appId),
      ...(init.headers ?? {}),
    },
  });
  const body = (await response.json().catch(() => null)) as
    | { data?: T; errors?: { code?: string; message?: string }[] }
    | null;
  if (!response.ok) {
    const error = body?.errors?.[0];
    throw new DerivError(error?.code ?? `HTTP${response.status}`, error?.message ?? `Deriv respondió ${response.status}`);
  }
  return (body?.data ?? body) as T;
}

export async function listAccounts(token: string, appId: string): Promise<DerivAccount[]> {
  const rows = await rest<Array<DerivAccount & { balance: number | string }>>("/trading/v1/options/accounts", token, appId);
  return rows.map((account) => ({
    ...account,
    balance: Number(account.balance),
    account_type: account.account_type === "real" ? "real" : "demo",
  }));
}

export async function openAccountSocket(token: string, appId: string, accountId: string): Promise<DerivSocket> {
  const data = await rest<{ url: string }>(
    `/trading/v1/options/accounts/${encodeURIComponent(accountId)}/otp`,
    token,
    appId,
    { method: "POST" },
  );
  const socket = new DerivSocket();
  await socket.connect(data.url);
  return socket;
}

export interface ProposalQuote {
  id: string;
  askPrice: number;
  payout: number;
}

export async function quoteContract(
  socket: DerivSocket,
  input: {
    symbol: string;
    contractType: ContractType;
    barrier?: string;
    stake: number;
    currency: string;
    duration: number;
  },
): Promise<ProposalQuote> {
  const request: Record<string, unknown> = {
    proposal: 1,
    amount: input.stake,
    basis: "stake",
    contract_type: input.contractType,
    currency: input.currency,
    duration: input.duration,
    duration_unit: "t",
    underlying_symbol: input.symbol,
  };
  if (input.barrier !== undefined) request.barrier = input.barrier;
  const response = await socket.send(request);
  const proposal = response.proposal as { id: string; ask_price: number; payout: number };
  return { id: proposal.id, askPrice: proposal.ask_price, payout: proposal.payout };
}

export async function buyContract(socket: DerivSocket, proposalId: string, price: number): Promise<number> {
  const response = await socket.send({ buy: proposalId, price });
  const buy = response.buy as { contract_id: number };
  return buy.contract_id;
}

export function watchContract(
  socket: DerivSocket,
  contractId: number,
  onUpdate: (contract: Record<string, unknown>) => void,
): () => void {
  let subscriptionId: string | undefined;
  const off = socket.onMessage((message) => {
    if (message.msg_type !== "proposal_open_contract") return;
    const contract = message.proposal_open_contract as Record<string, unknown> | undefined;
    if (!contract || Number(contract.contract_id) !== contractId) return;
    const subscription = message.subscription as { id?: string } | undefined;
    if (subscription?.id) subscriptionId = subscription.id;
    onUpdate(contract);
  });
  socket.send({ proposal_open_contract: 1, contract_id: contractId, subscribe: 1 }).catch(() => undefined);
  return () => {
    off();
    if (subscriptionId) socket.send({ forget: subscriptionId }).catch(() => undefined);
  };
}

export async function loadHistory(socket: DerivSocket, symbol: string, count = 500): Promise<{ ticks: Tick[]; pipSize: number }> {
  const response = await socket.send({
    ticks_history: symbol,
    end: "latest",
    count,
    style: "ticks",
  });
  const history = response.history as { times: number[]; prices: number[] };
  const ticks = history.times.map((epoch, index) => ({ epoch, quote: history.prices[index] }));
  return { ticks, pipSize: Number(response.pip_size ?? 2) };
}

function randomString(bytes = 32): string {
  const array = new Uint8Array(bytes);
  crypto.getRandomValues(array);
  return btoa(String.fromCharCode(...array)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function sha256(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

/** App ID de la aplicación OAuth ya registrada en Deriv. Es un identificador público, no un secreto. */
export const DERIV_APP_ID = "34cWAizUU1SVNwkV0gAw0";

export interface AuthInfo {
  access_token: string;
  refresh_token?: string;
  expires_at: number;
  app_id: string;
}

export function redirectUri(): string {
  return window.location.origin;
}

export function readAuthInfo(): AuthInfo | null {
  try {
    const raw = localStorage.getItem("auth_info");
    if (!raw) return null;
    const info = JSON.parse(raw) as AuthInfo;
    if (!info.access_token || !info.app_id) return null;
    if (info.expires_at && Date.now() > info.expires_at * 1000) return null;
    return info;
  } catch {
    return null;
  }
}

export function clearAuthInfo(): void {
  localStorage.removeItem("auth_info");
  localStorage.removeItem("dv_token");
  sessionStorage.removeItem("dv_token");
  sessionStorage.removeItem("dv_pkce");
  sessionStorage.removeItem("dv_oauth_state");
  sessionStorage.removeItem("dv_oauth_app");
}

function storeAuthInfo(info: AuthInfo): void {
  localStorage.setItem("auth_info", JSON.stringify(info));
  localStorage.setItem("dv_app", info.app_id);
  localStorage.setItem("dv_token", info.access_token);
}

export async function beginOAuth(appId = DERIV_APP_ID, signup = false): Promise<void> {
  if (!appId) throw new DerivError("MissingAppId", "Falta el App ID de Deriv");
  const verifier = randomString(48);
  const state = randomString(32);
  sessionStorage.setItem("dv_pkce", verifier);
  sessionStorage.setItem("dv_oauth_state", state);
  sessionStorage.setItem("dv_oauth_app", appId);
  const challenge = await sha256(verifier);
  const url = new URL(AUTH_URL);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", appId);
  url.searchParams.set("redirect_uri", redirectUri());
  url.searchParams.set("scope", "trade");
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("lang", "ES");
  if (signup) url.searchParams.set("prompt", "registration");
  window.location.replace(url.toString());
}

function cleanOAuthUrl(): void {
  const url = new URL(window.location.href);
  for (const key of ["code", "state", "scope", "error", "error_description"]) url.searchParams.delete(key);
  window.history.replaceState({}, "", `${url.pathname}${url.search}`);
}

export async function finishOAuth(): Promise<{ token: string; appId: string } | null> {
  const params = new URLSearchParams(window.location.search);
  const oauthError = params.get("error");
  if (oauthError) {
    const description = params.get("error_description") ?? "Deriv rechazó el inicio de sesión";
    cleanOAuthUrl();
    throw new DerivError(oauthError, description);
  }
  const code = params.get("code");
  const state = params.get("state");
  if (!code) return null;
  const expected = sessionStorage.getItem("dv_oauth_state");
  const verifier = sessionStorage.getItem("dv_pkce");
  const appId = sessionStorage.getItem("dv_oauth_app") || DERIV_APP_ID;
  if (!verifier || !state || state !== expected) {
    cleanOAuthUrl();
    throw new DerivError("OAuthState", "La respuesta de Deriv no coincide con el inicio de sesión");
  }
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: appId,
    code,
    code_verifier: verifier,
    redirect_uri: redirectUri(),
  });
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const payload = (await response.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error_description?: string;
    error?: string;
  };
  if (!response.ok || !payload.access_token) {
    cleanOAuthUrl();
    throw new DerivError(payload.error ?? "OAuth", payload.error_description ?? "Deriv rechazó el inicio de sesión");
  }
  storeAuthInfo({
    access_token: payload.access_token,
    refresh_token: payload.refresh_token,
    expires_at: Math.floor(Date.now() / 1000) + (payload.expires_in ?? 3600),
    app_id: appId,
  });
  sessionStorage.removeItem("dv_pkce");
  sessionStorage.removeItem("dv_oauth_state");
  cleanOAuthUrl();
  return { token: payload.access_token, appId };
}

export async function refreshAuth(info: AuthInfo): Promise<AuthInfo> {
  if (!info.refresh_token) throw new DerivError("TokenExpired", "La sesión de Deriv caducó. Vuelve a iniciar sesión.");
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: info.refresh_token,
    client_id: info.app_id,
  });
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const payload = (await response.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
  };
  if (!response.ok || !payload.access_token) {
    clearAuthInfo();
    throw new DerivError("TokenExpired", "La sesión de Deriv caducó. Vuelve a iniciar sesión.");
  }
  const next: AuthInfo = {
    access_token: payload.access_token,
    refresh_token: payload.refresh_token ?? info.refresh_token,
    expires_at: Math.floor(Date.now() / 1000) + (payload.expires_in ?? 3600),
    app_id: info.app_id,
  };
  storeAuthInfo(next);
  return next;
}

export function preferredAccount(accounts: DerivAccount[], kind: AccountKind): DerivAccount | undefined {
  return accounts.find((account) => account.account_type === kind && account.status !== "inactive") ?? accounts[0];
}
