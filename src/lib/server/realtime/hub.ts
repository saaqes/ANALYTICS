import type WebSocket from "ws";
import { singleton } from "../singleton";

export type ServerEvent =
  | { type: "tick"; symbol: string; epoch: number; quote: number; pipSize: number }
  | { type: "connection"; status: string; detail?: string; accountId?: string | null }
  | { type: "balance"; balance: number; currency: string; accountId: string }
  | { type: "contract"; contract: Record<string, unknown> }
  | { type: "trade"; trade: Record<string, unknown> }
  | { type: "risk"; session: Record<string, unknown> }
  | { type: "auto"; run: Record<string, unknown> | null }
  | { type: "error"; message: string; code?: string };

class Hub {
  private byUser = new Map<string, Set<WebSocket>>();
  private tickSubs = new Map<WebSocket, Set<string>>();

  add(userId: string, ws: WebSocket) {
    if (!this.byUser.has(userId)) this.byUser.set(userId, new Set());
    this.byUser.get(userId)!.add(ws);
    this.tickSubs.set(ws, new Set());
  }

  remove(userId: string, ws: WebSocket) {
    this.byUser.get(userId)?.delete(ws);
    if (this.byUser.get(userId)?.size === 0) this.byUser.delete(userId);
    this.tickSubs.delete(ws);
  }

  symbolsOf(ws: WebSocket) {
    return this.tickSubs.get(ws) ?? new Set<string>();
  }

  send(userId: string, ev: ServerEvent) {
    const set = this.byUser.get(userId);
    if (!set) return;
    const data = JSON.stringify(ev);
    for (const ws of set) if (ws.readyState === 1) ws.send(data);
  }

  sendTo(ws: WebSocket, ev: ServerEvent) {
    if (ws.readyState === 1) ws.send(JSON.stringify(ev));
  }

  isOnline(userId: string) {
    return (this.byUser.get(userId)?.size ?? 0) > 0;
  }
}

export const hub = () => singleton("hub", () => new Hub());
