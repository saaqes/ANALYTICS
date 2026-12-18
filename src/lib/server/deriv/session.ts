import { EventEmitter } from "node:events";
import { one, query } from "../db";
import { decrypt } from "../crypto";
import { env } from "../env";
import { hub } from "../realtime/hub";
import { singleton } from "../singleton";
import { audit } from "../audit";
import { DerivApiError, DerivConnection, type ConnStatus } from "./connection";
import { getOtpUrl, listAccounts, type DerivAccount } from "./rest";
import { recordSettlement } from "../risk/service";

export interface OpenContractInfo {
  contractId: number;
  tradeId: string | null;
  stake: number;
  symbol: string;
  contractType: string;
}

/**
 * Sesión de Deriv de un usuario: token (solo en memoria del servidor), cuentas,
 * conexión autenticada por OTP a la cuenta activa, saldo en vivo y seguimiento de contratos.
 */
export class DerivUserSession extends EventEmitter {
  conn: DerivConnection | null = null;
  accounts: DerivAccount[] = [];
  activeAccount: DerivAccount | null = null;
  balance: number | null = null;
  status: ConnStatus = "closed";
  open = new Map<number, OpenContractInfo>();
  private pocForgets = new Map<number, () => Promise<void>>();

  constructor(public userId: string, private token: string, public tokenExpiresAt: Date) {
    super();
  }

  get expired() {
    return this.tokenExpiresAt.getTime() <= Date.now();
  }

  async refreshAccounts(): Promise<DerivAccount[]> {
    this.accounts = await listAccounts(this.token);
    for (const a of this.accounts) {
      await query(
        `INSERT INTO deriv_accounts (user_id, account_id, account_type, currency, account_group, status, balance, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7, now())
         ON CONFLICT (user_id, account_id) DO UPDATE SET account_type=EXCLUDED.account_type, currency=EXCLUDED.currency,
           account_group=EXCLUDED.account_group, status=EXCLUDED.status, balance=EXCLUDED.balance, updated_at=now()`,
        [this.userId, a.account_id, a.account_type, a.currency, a.group, a.status, a.balance],
      );
    }
    return this.accounts;
  }

  /** Conecta el WebSocket autenticado de la cuenta indicada (OTP nuevo en cada (re)conexión). */
  async activate(accountId: string): Promise<void> {
    if (this.expired) throw new DerivApiError("TokenExpired", "La autorización de Deriv caducó. Vuelve a conectar tu cuenta.");
    if (!this.accounts.length) await this.refreshAccounts();
    const acc = this.accounts.find((a) => a.account_id === accountId);
    if (!acc) throw new DerivApiError("AccountNotFound", "La cuenta no pertenece a la autorización de este usuario");
    if (this.conn && this.activeAccount?.account_id === accountId && this.conn.state === "open") return;
    await this.deactivate();
    this.activeAccount = acc;
    this.balance = acc.balance;
    const conn = new DerivConnection({ label: `user:${this.userId}`, urlProvider: () => getOtpUrl(this.token, accountId) });
    this.conn = conn;
    conn.on("status", (s: ConnStatus, detail?: string) => {
      this.status = s;
      hub().send(this.userId, { type: "connection", status: s, detail, accountId });
      this.emit("status", s);
      if (s === "open") this.afterOpen().catch((e) => console.error("[deriv] afterOpen", e.message));
    });
    conn.on("reconnect_error", (e: Error) => hub().send(this.userId, { type: "error", message: e.message }));
    await conn.open();
    await query(
      `INSERT INTO user_settings (user_id, active_account_id) VALUES ($1, $2)
       ON CONFLICT (user_id) DO UPDATE SET active_account_id = EXCLUDED.active_account_id, updated_at = now()`,
      [this.userId, accountId],
    );
  }

  /** Suscripciones de saldo y contratos; se ejecuta en cada (re)conexión. */
  private async afterOpen() {
    const conn = this.conn!;
    const acc = this.activeAccount!;
    // Las suscripciones de saldo se re-suscriben automáticamente; solo se crean una vez por conexión.
    if (!(conn as any).__balanceSub) {
      (conn as any).__balanceSub = true;
      const onBalance = (msg: any) => {
        if (!msg.balance) return;
        this.balance = msg.balance.balance;
        hub().send(this.userId, { type: "balance", balance: msg.balance.balance, currency: msg.balance.currency, accountId: acc.account_id });
        query(`UPDATE deriv_accounts SET balance=$3, updated_at=now() WHERE user_id=$1 AND account_id=$2`, [this.userId, acc.account_id, msg.balance.balance]).catch(() => undefined);
      };
      const { first } = await conn.subscribe({ balance: 1 }, onBalance);
      onBalance(first);
    }
    await this.reconcile();
  }

  /** Recupera contratos abiertos (portfolio) y concilia operaciones pendientes tras una desconexión. */
  async reconcile() {
    const conn = this.conn;
    const acc = this.activeAccount;
    if (!conn || !acc) return;
    const res = await conn.send<any>({ portfolio: 1 });
    const contracts: any[] = res.portfolio?.contracts ?? [];
    for (const c of contracts) {
      let trade = await one<{ id: string; stake: string }>(`SELECT id, stake FROM trades WHERE account_id=$1 AND contract_id=$2`, [acc.account_id, c.contract_id]);
      if (!trade) {
        // ¿Corresponde a una compra cuya confirmación se perdió?
        trade = await one(
          `UPDATE trades SET contract_id=$2, buy_transaction_id=$3, buy_price=$4, payout=$5, status='open', error_message=NULL,
             purchase_time=to_timestamp($6), longcode=$7
           WHERE id = (SELECT id FROM trades WHERE user_id=$1 AND account_id=$8 AND status='pending' AND contract_id IS NULL
                       AND symbol=$9 AND contract_type=$10 AND stake=$4 AND created_at > now() - interval '10 minutes'
                       ORDER BY created_at LIMIT 1)
           RETURNING id, stake`,
          [this.userId, c.contract_id, c.transaction_id, c.buy_price, c.payout, c.purchase_time, c.longcode, acc.account_id, c.underlying_symbol, c.contract_type],
        );
      }
      this.track(c.contract_id, trade?.id ?? null, Number(c.buy_price), c.underlying_symbol, c.contract_type).catch(() => undefined);
    }
    // Pendientes sin contrato abierto: buscar en el historial oficial; si no aparecen, se marcan como no confirmadas.
    const pend = await query<{ id: string; symbol: string; contract_type: string; stake: string; created_at: Date }>(
      `SELECT id, symbol, contract_type, stake, created_at FROM trades WHERE user_id=$1 AND account_id=$2 AND status='pending' AND contract_id IS NULL
       AND created_at < now() - interval '20 seconds'`,
      [this.userId, acc.account_id],
    );
    if (pend.length) {
      const pt = await conn.send<any>({ profit_table: 1, limit: 50, sort: "DESC", description: 1 });
      for (const p of pend) {
        const match = (pt.profit_table?.transactions ?? []).find(
          (t: any) => t.underlying_symbol === p.symbol && t.contract_type === p.contract_type && Number(t.buy_price) === Number(p.stake) &&
            Math.abs(t.purchase_time * 1000 - p.created_at.getTime()) < 120_000,
        );
        if (match?.contract_id) {
          await query(`UPDATE trades SET contract_id=$2, buy_transaction_id=$3, buy_price=$4, payout=$5, status='open', purchase_time=to_timestamp($6) WHERE id=$1`,
            [p.id, match.contract_id, match.transaction_id, match.buy_price, match.payout, match.purchase_time]);
          this.track(match.contract_id, p.id, Number(match.buy_price), p.symbol, p.contract_type).catch(() => undefined);
        } else if (Date.now() - p.created_at.getTime() > 120_000) {
          await query(`UPDATE trades SET status='failed', error_message='Deriv no confirmó la compra (no aparece en el historial oficial)' WHERE id=$1`, [p.id]);
        }
      }
    }
  }

  /** Sigue un contrato con proposal_open_contract hasta su liquidación. */
  async track(contractId: number, tradeId: string | null, stake: number, symbol: string, contractType: string) {
    if (this.pocForgets.has(contractId) || !this.conn) return;
    this.open.set(contractId, { contractId, tradeId, stake, symbol, contractType });
    const onPoc = async (msg: any) => {
      const poc = msg.proposal_open_contract;
      if (!poc || !poc.contract_id) return;
      hub().send(this.userId, { type: "contract", contract: poc });
      if (tradeId && poc.entry_spot != null) {
        query(`UPDATE trades SET entry_spot=$2, entry_time=to_timestamp($3) WHERE id=$1 AND status='open' AND entry_spot IS NULL`,
          [tradeId, String(poc.entry_spot), poc.entry_spot_time ?? poc.date_start]).catch(() => undefined);
      }
      if (poc.is_sold === 1 || poc.status === "won" || poc.status === "lost") await this.settle(contractId, tradeId, poc);
    };
    const { first, forget } = await this.conn.subscribe({ proposal_open_contract: 1, contract_id: contractId }, (m) => void onPoc(m));
    this.pocForgets.set(contractId, forget);
    await onPoc(first);
  }

  private async settle(contractId: number, tradeId: string | null, poc: any) {
    if (!this.open.has(contractId)) return;
    this.open.delete(contractId);
    const forget = this.pocForgets.get(contractId);
    this.pocForgets.delete(contractId);
    forget?.().catch(() => undefined);
    const profit = Number(poc.profit);
    const status = poc.status === "won" || poc.status === "lost" ? poc.status : poc.status === "cancelled" ? "cancelled" : "sold";
    if (tradeId) {
      const row = await one<any>(
        `UPDATE trades SET status=$2, profit=$3, sell_price=$4, exit_spot=$5, exit_time=to_timestamp($6), entry_spot=COALESCE(entry_spot,$7),
           sell_transaction_id=$8
         WHERE id=$1 AND status IN ('open','pending') RETURNING *`,
        [tradeId, status, profit, poc.sell_price != null ? Number(poc.sell_price) : null, poc.exit_spot ?? null,
         poc.exit_spot_time ?? poc.sell_time ?? null, poc.entry_spot ?? null, poc.transaction_ids?.sell ?? null],
      );
      if (row) {
        hub().send(this.userId, { type: "trade", trade: row });
        if (row.risk_session_id) {
          const rs = await recordSettlement(this.userId, row.risk_session_id, profit);
          hub().send(this.userId, { type: "risk", session: rs as unknown as Record<string, unknown> });
          this.emit("settled", row, rs);
        }
      }
    }
  }

  async deactivate() {
    for (const f of this.pocForgets.values()) f().catch(() => undefined);
    this.pocForgets.clear();
    this.open.clear();
    this.conn?.removeAllListeners();
    this.conn?.close();
    this.conn = null;
    this.status = "closed";
  }
}

class SessionManager {
  private sessions = new Map<string, DerivUserSession>();
  private loading = new Map<string, Promise<DerivUserSession | null>>();

  async get(userId: string): Promise<DerivUserSession | null> {
    const s = this.sessions.get(userId);
    if (s) return s;
    if (!this.loading.has(userId)) this.loading.set(userId, this.load(userId).finally(() => this.loading.delete(userId)));
    return this.loading.get(userId)!;
  }

  private async load(userId: string): Promise<DerivUserSession | null> {
    const row = await one<{ token_enc: string; token_expires_at: Date }>(`SELECT token_enc, token_expires_at FROM deriv_connections WHERE user_id=$1`, [userId]);
    if (!row) return null;
    const token = decrypt(row.token_enc, env().ENCRYPTION_KEY);
    const s = new DerivUserSession(userId, token, row.token_expires_at);
    this.sessions.set(userId, s);
    return s;
  }

  /** Sesión conectada a la cuenta activa (la activa si hace falta). */
  async connected(userId: string): Promise<DerivUserSession> {
    const s = await this.get(userId);
    if (!s) throw new DerivApiError("NotConnected", "Conecta tu cuenta de Deriv en Ajustes");
    if (s.expired) throw new DerivApiError("TokenExpired", "La autorización de Deriv caducó. Vuelve a conectar tu cuenta.");
    if (!s.conn || !s.activeAccount) {
      const st = await one<{ active_account_id: string | null }>(`SELECT active_account_id FROM user_settings WHERE user_id=$1`, [userId]);
      if (!s.accounts.length) await s.refreshAccounts();
      const target = st?.active_account_id && s.accounts.some((a) => a.account_id === st.active_account_id)
        ? st.active_account_id
        : (s.accounts.find((a) => a.account_type === "demo" && a.status === "active") ?? s.accounts[0])?.account_id;
      if (!target) throw new DerivApiError("NoAccounts", "No hay cuentas de opciones disponibles en Deriv");
      await s.activate(target);
    }
    return s;
  }

  async disconnect(userId: string) {
    const s = this.sessions.get(userId);
    await s?.deactivate();
    this.sessions.delete(userId);
    await query(`DELETE FROM deriv_connections WHERE user_id=$1`, [userId]);
    await query(`DELETE FROM deriv_accounts WHERE user_id=$1`, [userId]);
    await query(`UPDATE user_settings SET active_account_id=NULL WHERE user_id=$1`, [userId]);
    await audit(userId, "deriv.disconnect");
    hub().send(userId, { type: "connection", status: "closed", accountId: null });
  }

  /** Sustituye el token tras una nueva autorización OAuth. */
  async replace(userId: string) {
    const old = this.sessions.get(userId);
    await old?.deactivate();
    this.sessions.delete(userId);
  }
}

export const sessions = () => singleton("sessions", () => new SessionManager());
