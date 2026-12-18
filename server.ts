/**
 * Servidor de ANALYTICS: Next.js + WebSocket en tiempo real (/ws) en el mismo proceso Node.js.
 * El navegador NUNCA se conecta directamente a Deriv con credenciales: el backend mantiene las
 * conexiones autenticadas (OTP) y reenvía ticks, saldo y contratos por este WebSocket.
 */
import nextEnv from "@next/env";
import { createServer } from "node:http";
import { parse } from "node:url";
import next from "next";
import { WebSocketServer, type WebSocket } from "ws";
import { env } from "./src/lib/server/env";
import { tokenFromCookieHeader, userFromToken } from "./src/lib/server/sessionToken";
import { hub } from "./src/lib/server/realtime/hub";
import { market } from "./src/lib/server/deriv/market";
import { sessions } from "./src/lib/server/deriv/session";
import { rateLimit } from "./src/lib/server/rateLimit";

nextEnv.loadEnvConfig(process.cwd());

const cfg = env();
const dev = cfg.NODE_ENV !== "production";
const app = next({ dev, hostname: "0.0.0.0", port: cfg.PORT });
const handle = app.getRequestHandler();

await app.prepare();

const server = createServer((req, res) => handle(req, res, parse(req.url ?? "/", true)));
const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
const upgradeHandler = app.getUpgradeHandler?.();

server.on("upgrade", async (req, socket, head) => {
  const { pathname } = parse(req.url ?? "/");
  if (pathname !== "/ws") {
    // HMR de Next.js en desarrollo
    if (upgradeHandler) return upgradeHandler(req, socket, head);
    return socket.destroy();
  }
  const origin = req.headers.origin;
  if (origin && new URL(origin).host !== req.headers.host) return socket.destroy();
  const user = await userFromToken(tokenFromCookieHeader(req.headers.cookie)).catch(() => null);
  if (!user) {
    socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
    return socket.destroy();
  }
  wss.handleUpgrade(req, socket, head, (ws) => onClient(ws, user.id));
});

function onClient(ws: WebSocket, userId: string) {
  const h = hub();
  h.add(userId, ws);
  const unsubs = new Map<string, () => void>();
  let alive = true;
  ws.on("pong", () => (alive = true));
  const hb = setInterval(() => {
    if (!alive) return ws.terminate();
    alive = false;
    ws.ping();
  }, 30_000);

  // Estado inicial y conexión de la cuenta activa (si el usuario ya autorizó Deriv)
  sessions()
    .get(userId)
    .then(async (s) => {
      if (!s) return h.sendTo(ws, { type: "connection", status: "not_connected" });
      if (s.expired) return h.sendTo(ws, { type: "connection", status: "expired" });
      try {
        const live = await sessions().connected(userId);
        h.sendTo(ws, { type: "connection", status: live.status, accountId: live.activeAccount?.account_id });
        if (live.balance != null) h.sendTo(ws, { type: "balance", balance: live.balance, currency: live.activeAccount!.currency, accountId: live.activeAccount!.account_id });
      } catch (e) {
        h.sendTo(ws, { type: "error", message: (e as Error).message });
      }
    })
    .catch(() => undefined);

  ws.on("message", async (raw) => {
    if (!rateLimit(`ws:${userId}`, 120, 60_000).ok) return;
    let msg: { type?: string; symbol?: string };
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    const symbol = typeof msg.symbol === "string" && /^\w{2,30}$/.test(msg.symbol) ? msg.symbol : null;
    if (msg.type === "subscribe_ticks" && symbol && !unsubs.has(symbol)) {
      if (unsubs.size >= 4) {
        const [first] = unsubs.keys();
        unsubs.get(first!)?.();
        unsubs.delete(first!);
      }
      try {
        const un = await market().subscribe(symbol, (t) => h.sendTo(ws, { type: "tick", symbol, epoch: t.epoch, quote: t.quote, pipSize: t.pipSize }));
        unsubs.set(symbol, un);
      } catch (e) {
        h.sendTo(ws, { type: "error", message: `Ticks de ${symbol}: ${(e as Error).message}` });
      }
    } else if (msg.type === "unsubscribe_ticks" && symbol) {
      unsubs.get(symbol)?.();
      unsubs.delete(symbol);
    }
  });

  ws.on("close", () => {
    clearInterval(hb);
    for (const un of unsubs.values()) un();
    h.remove(userId, ws);
  });
}

market()
  .conn.on("status", (s: string) => console.log(`[deriv:public] ${s}`));

server.listen(cfg.PORT, () => {
  console.log(`ANALYTICS escuchando en ${cfg.APP_URL} (${dev ? "desarrollo" : "producción"})`);
});
