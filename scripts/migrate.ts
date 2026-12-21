/** Aplica las migraciones SQL de db/migrations en orden (idempotente). */
import nextEnv from "@next/env";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import pg from "pg";

nextEnv.loadEnvConfig(process.cwd());

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("Falta DATABASE_URL");
  process.exit(1);
}

const client = new pg.Client({ connectionString: url });
await client.connect();
await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
const dir = path.resolve(process.cwd(), "db/migrations");
const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
for (const f of files) {
  const done = await client.query(`SELECT 1 FROM schema_migrations WHERE name=$1`, [f]);
  if (done.rowCount) continue;
  const sql = await readFile(path.join(dir, f), "utf8");
  await client.query("BEGIN");
  try {
    await client.query(sql);
    await client.query(`INSERT INTO schema_migrations (name) VALUES ($1)`, [f]);
    await client.query("COMMIT");
    console.log(`✓ ${f}`);
  } catch (e) {
    await client.query("ROLLBACK");
    console.error(`✗ ${f}: ${(e as Error).message}`);
    process.exit(1);
  }
}
await client.end();
console.log("Migraciones al día");
