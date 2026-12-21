/**
 * Pruebas de integración con PostgreSQL real. Se ejecutan solo si TEST_DATABASE_URL está definido
 * (base de datos de pruebas con las migraciones aplicadas: `DATABASE_URL=$TEST_DATABASE_URL npm run db:migrate`).
 */
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;

d("PostgreSQL integration", () => {
  let db: typeof import("@/lib/server/db");
  let risk: typeof import("@/lib/server/risk/service");
  let userId: string;

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.ENCRYPTION_KEY ??= randomBytes(32).toString("base64");
    db = await import("@/lib/server/db");
    risk = await import("@/lib/server/risk/service");
    const u = await db.one<{ id: string }>(`INSERT INTO users (email, name, password_hash) VALUES ($1,'t','x') RETURNING id`, [`t-${randomUUID()}@example.com`]);
    userId = u!.id;
  });

  afterAll(async () => {
    if (userId) await db.query(`DELETE FROM users WHERE id=$1`, [userId]).catch(() => undefined);
    await db.pool().end();
  });

  it("Risk Shield halts after 3 losses and only the user can open a new session", async () => {
    const s = await risk.getActiveRiskSession(userId, "DOT90001");
    for (let i = 0; i < 3; i++) await risk.recordSettlement(userId, s.id, -1);
    const after = await risk.getActiveRiskSession(userId, "DOT90001");
    expect(after.id).toBe(s.id);
    expect(after.halted).toBe(true);
    expect(after.losses).toBe(3);
    const fresh = await risk.resetRiskSession(userId, "DOT90001");
    expect(fresh.id).not.toBe(s.id);
    expect(fresh.losses).toBe(0);
    expect(fresh.halted).toBe(false);
  });

  it("settled trades cannot be edited or deleted", async () => {
    const t = await db.one<{ id: string }>(
      `INSERT INTO trades (user_id, account_id, account_type, idempotency_key, method, symbol, contract_type, stake, currency, status)
       VALUES ($1,'DOT90001','demo',$2,'manual','R_75','DIGITEVEN',1,'USD','open') RETURNING id`,
      [userId, randomUUID()],
    );
    await db.query(`UPDATE trades SET status='lost', profit=-1 WHERE id=$1`, [t!.id]);
    await expect(db.query(`UPDATE trades SET profit=5, status='won' WHERE id=$1`, [t!.id])).rejects.toThrow(/immutable/);
    await expect(db.query(`DELETE FROM trades WHERE id=$1`, [t!.id])).rejects.toThrow(/immutable/);
  });

  it("idempotency key prevents duplicate trade rows", async () => {
    const key = randomUUID();
    const ins = () =>
      db.query(
        `INSERT INTO trades (user_id, account_id, account_type, idempotency_key, method, symbol, contract_type, stake, currency, status)
         VALUES ($1,'DOT90001','demo',$2,'manual','R_75','DIGITEVEN',1,'USD','pending')`,
        [userId, key],
      );
    await ins();
    await expect(ins()).rejects.toThrow(/duplicate key/);
  });
});
