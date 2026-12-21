import WebSocket from "ws";
import { EventEmitter } from "node:events";
import { HttpsProxyAgent } from "https-proxy-agent";

/** Respeta HTTPS_PROXY / NO_PROXY (redes corporativas). Sin proxy configurado, conexión directa. */
export function proxyAgentFor(url: string): HttpsProxyAgent<string> | undefined {
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
  if (!proxy) return undefined;
  const host = new URL(url).hostname;
  const noProxy = (process.env.NO_PROXY || process.env.no_proxy || "").split(",").map((h) => h.trim().replace(/^\*?\./, "")).filter(Boolean);
  if (noProxy.some((h) => host === h || host.endsWith(`.${h}`))) return undefined;
  return new HttpsProxyAgent(proxy);
}

export class DerivApiError extends Error {
  readonly name = "DerivApiError";
  constructor(public code: string, message: string, public msgType?: string) {
    super(message);
  }
}

export type ConnStatus = "connecting" | "open" | "reconnecting" | "closed";

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout; msgType: string };
type Sub = { request: Record<string, unknown>; onMessage: (msg: any) => void; subscriptionId?: string; active: boolean };

export interface DerivConnectionOptions {
  /** Devuelve la URL WebSocket. Para cuentas autenticadas debe pedir un OTP nuevo en cada llamada. */
  urlProvider: () => Promise<string>;
  label: string;
  pingIntervalMs?: number;
  requestTimeoutMs?: number;
  maxBackoffMs?: number;
}

/**
 * Cliente WebSocket para la API de opciones de Deriv:
 * - correlación por req_id
 * - ping cada 30 s
 * - reconexión con backoff exponencial y jitter, con OTP nuevo
 * - re-suscripción automática de streams
 * Las solicitudes en curso al caer la conexión se rechazan: el llamador decide qué hacer
 * (una compra sin confirmar nunca se da por buena).
 */
export class DerivConnection extends EventEmitter {
  private ws: WebSocket | null = null;
  private reqId = 0;
  private pending = new Map<number, Pending>();
  private subs = new Set<Sub>();
  private status: ConnStatus = "closed";
  private stopped = false;
  private attempt = 0;
  private pingTimer: NodeJS.Timeout | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private openPromise: Promise<void> | null = null;

  constructor(private opts: DerivConnectionOptions) {
    super();
    this.setMaxListeners(100);
  }

  get state(): ConnStatus {
    return this.status;
  }

  private setStatus(s: ConnStatus, detail?: string) {
    if (this.status === s) return;
    this.status = s;
    this.emit("status", s, detail);
  }

  async open(): Promise<void> {
    if (this.status === "open") return;
    if (this.openPromise) return this.openPromise;
    this.stopped = false;
    this.openPromise = this.connectOnce().finally(() => (this.openPromise = null));
    return this.openPromise;
  }

  private async connectOnce(): Promise<void> {
    this.setStatus(this.attempt === 0 ? "connecting" : "reconnecting");
    const url = await this.opts.urlProvider();
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(url, { handshakeTimeout: 15_000, agent: proxyAgentFor(url) });
      this.ws = ws;
      let opened = false;
      ws.on("open", () => {
        opened = true;
        this.attempt = 0;
        this.setStatus("open");
        this.startPing();
        this.resubscribeAll();
        resolve();
      });
      ws.on("message", (data) => this.onMessage(data.toString()));
      ws.on("error", (err) => {
        if (!opened) reject(new DerivApiError("ConnectionError", `No se pudo conectar con Deriv: ${err.message}`));
      });
      ws.on("close", (code) => {
        this.stopPing();
        this.failPending(new DerivApiError("Disconnected", `Conexión con Deriv interrumpida (código ${code})`));
        for (const s of this.subs) s.subscriptionId = undefined;
        if (this.ws === ws) this.ws = null;
        if (!opened) return;
        if (this.stopped) {
          this.setStatus("closed");
        } else {
          this.setStatus("reconnecting", `close ${code}`);
          this.scheduleReconnect();
        }
      });
    }).catch((e) => {
      if (!this.stopped) {
        this.setStatus("reconnecting", (e as Error).message);
        this.scheduleReconnect();
      }
      throw e;
    });
  }

  private scheduleReconnect() {
    if (this.stopped || this.reconnectTimer) return;
    const base = Math.min(1000 * 2 ** this.attempt, this.opts.maxBackoffMs ?? 30_000);
    const delay = base / 2 + Math.random() * (base / 2);
    this.attempt++;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.open().catch((e) => this.emit("reconnect_error", e));
    }, delay);
  }

  private startPing() {
    this.stopPing();
    this.pingTimer = setInterval(() => {
      this.send({ ping: 1 }, 10_000).catch(() => this.ws?.terminate());
    }, this.opts.pingIntervalMs ?? 30_000);
  }

  private stopPing() {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
  }

  private failPending(err: Error) {
    for (const [id, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(err);
      this.pending.delete(id);
    }
  }

  private onMessage(raw: string) {
    let msg: any;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    const subId: string | undefined = msg.subscription?.id;
    const reqId: number | undefined = msg.req_id;
    if (reqId !== undefined && this.pending.has(reqId)) {
      const p = this.pending.get(reqId)!;
      clearTimeout(p.timer);
      this.pending.delete(reqId);
      if (msg.error) p.reject(new DerivApiError(msg.error.code ?? "ApiError", msg.error.message ?? "Error de la API de Deriv", msg.msg_type));
      else p.resolve(msg);
      return;
    }
    // Mensajes de stream: se enrutan a su suscripción.
    if (!subId) return;
    for (const s of this.subs) {
      if (s.subscriptionId === subId && s.active) s.onMessage(msg);
    }
  }

  /** Envía una solicitud y espera su respuesta. Lanza DerivApiError con el error real de Deriv. */
  send<T = any>(request: Record<string, unknown>, timeoutMs = this.opts.requestTimeoutMs ?? 20_000): Promise<T> {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new DerivApiError("NotConnected", "Sin conexión con Deriv"));
    }
    const req_id = ++this.reqId;
    const payload = { ...request, req_id };
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(req_id);
        reject(new DerivApiError("Timeout", "Deriv no respondió a tiempo"));
      }, timeoutMs);
      this.pending.set(req_id, { resolve, reject, timer, msgType: Object.keys(request)[0] ?? "?" });
      ws.send(JSON.stringify(payload));
    });
  }

  /**
   * Suscripción con re-suscripción automática tras reconectar.
   * Devuelve la primera respuesta y una función para cancelar.
   */
  async subscribe(request: Record<string, unknown>, onMessage: (msg: any) => void): Promise<{ first: any; forget: () => Promise<void> }> {
    const sub: Sub = { request: { ...request, subscribe: 1 }, onMessage, active: true };
    this.subs.add(sub);
    try {
      const first = await this.sendSub(sub);
      return {
        first,
        forget: async () => {
          sub.active = false;
          this.subs.delete(sub);
          if (sub.subscriptionId && this.status === "open") {
            await this.send({ forget: sub.subscriptionId }).catch(() => undefined);
          }
        },
      };
    } catch (e) {
      this.subs.delete(sub);
      throw e;
    }
  }

  private async sendSub(sub: Sub) {
    const req_id = ++this.reqId;
    sub.request.req_id = req_id;
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) throw new DerivApiError("NotConnected", "Sin conexión con Deriv");
    return new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(req_id);
        reject(new DerivApiError("Timeout", "Deriv no respondió a tiempo"));
      }, this.opts.requestTimeoutMs ?? 20_000);
      this.pending.set(req_id, {
        resolve: (msg) => {
          sub.subscriptionId = msg.subscription?.id;
          resolve(msg);
        },
        reject,
        timer,
        msgType: "subscribe",
      });
      ws.send(JSON.stringify(sub.request));
    });
  }

  private resubscribeAll() {
    for (const sub of this.subs) {
      if (!sub.active) continue;
      this.sendSub(sub).then(
        (msg) => sub.onMessage(msg),
        (e) => this.emit("resubscribe_error", sub.request, e),
      );
    }
  }

  close() {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.stopPing();
    this.subs.clear();
    this.ws?.close();
    this.ws = null;
    this.setStatus("closed");
  }
}
