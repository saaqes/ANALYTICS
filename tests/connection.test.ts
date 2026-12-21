import { afterEach, describe, expect, it } from "vitest";
import { WebSocketServer } from "ws";
import type { AddressInfo } from "node:net";
import { DerivConnection } from "@/lib/server/deriv/connection";

/** Servidor WebSocket local que imita el protocolo (req_id, error, subscription) para probar el cliente. */
function fakeDeriv() {
  const wss = new WebSocketServer({ port: 0 });
  const urls: string[] = [];
  let tickTimer: NodeJS.Timeout | null = null;
  wss.on("connection", (ws, req) => {
    urls.push(req.url ?? "");
    ws.on("message", (raw) => {
      const m = JSON.parse(raw.toString());
      if (m.ping) ws.send(JSON.stringify({ msg_type: "ping", ping: "pong", req_id: m.req_id }));
      else if (m.buy) ws.send(JSON.stringify({ msg_type: "buy", req_id: m.req_id, error: { code: "InsufficientBalance", message: "Your account balance is insufficient" } }));
      else if (m.ticks) {
        const id = `sub-${urls.length}`;
        ws.send(JSON.stringify({ msg_type: "tick", req_id: m.req_id, subscription: { id }, tick: { quote: 1, epoch: 1 } }));
        let e = 2;
        tickTimer = setInterval(() => ws.readyState === 1 && ws.send(JSON.stringify({ msg_type: "tick", req_id: m.req_id, subscription: { id }, tick: { quote: e, epoch: e++ } })), 20);
      }
    });
    ws.on("close", () => tickTimer && clearInterval(tickTimer));
  });
  const port = () => (wss.address() as AddressInfo).port;
  return { wss, urls, port };
}

let cleanup: (() => void)[] = [];
afterEach(() => {
  cleanup.forEach((f) => f());
  cleanup = [];
});

describe("DerivConnection", () => {
  it("correlates responses and surfaces the real Deriv error", async () => {
    const f = fakeDeriv();
    const c = new DerivConnection({ label: "t", urlProvider: async () => `ws://127.0.0.1:${f.port()}/` });
    cleanup.push(() => c.close(), () => f.wss.close());
    await c.open();
    await expect(c.send({ ping: 1 })).resolves.toMatchObject({ ping: "pong" });
    await expect(c.send({ buy: "x", price: 1 })).rejects.toMatchObject({ code: "InsufficientBalance", message: "Your account balance is insufficient" });
  });

  it("reconnects with a fresh URL (new OTP) and resubscribes streams", async () => {
    const f = fakeDeriv();
    let n = 0;
    const c = new DerivConnection({ label: "t", urlProvider: async () => `ws://127.0.0.1:${f.port()}/?otp=${++n}`, maxBackoffMs: 50 });
    cleanup.push(() => c.close(), () => f.wss.close());
    await c.open();
    const got: number[] = [];
    await c.subscribe({ ticks: "R_75" }, (m) => got.push(m.tick.quote));
    await new Promise((r) => setTimeout(r, 80));
    for (const client of f.wss.clients) client.terminate();
    await new Promise((r) => setTimeout(r, 400));
    expect(f.urls).toEqual(["/?otp=1", "/?otp=2"]);
    const before = got.length;
    await new Promise((r) => setTimeout(r, 100));
    expect(got.length).toBeGreaterThan(before);
    expect(c.state).toBe("open");
  });

  it("rejects in-flight requests when the socket drops", async () => {
    const wss = new WebSocketServer({ port: 0 });
    wss.on("connection", (ws) => ws.on("message", () => ws.terminate()));
    const c = new DerivConnection({ label: "t", urlProvider: async () => `ws://127.0.0.1:${(wss.address() as AddressInfo).port}/`, maxBackoffMs: 10_000 });
    cleanup.push(() => c.close(), () => wss.close());
    await c.open();
    await expect(c.send({ buy: "1", price: 1 })).rejects.toMatchObject({ code: "Disconnected" });
  });
});
