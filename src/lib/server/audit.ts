import { query } from "./db";

/** Registro de auditoría. Nunca incluir tokens ni secretos en `details`. */
export async function audit(userId: string | null, action: string, details: Record<string, unknown> = {}, ip?: string | null) {
  try {
    await query(`INSERT INTO audit_log (user_id, action, details, ip) VALUES ($1, $2, $3, $4)`, [
      userId,
      action,
      JSON.stringify(redact(details)),
      ip ?? null,
    ]);
  } catch (e) {
    console.error("[audit] failed", action, (e as Error).message);
  }
}

const SECRET_KEYS = /token|secret|password|otp|authorization|code_verifier/i;

export function redact(obj: unknown): unknown {
  if (Array.isArray(obj)) return obj.map(redact);
  if (obj && typeof obj === "object") {
    return Object.fromEntries(
      Object.entries(obj as Record<string, unknown>).map(([k, v]) => [k, SECRET_KEYS.test(k) ? "[redacted]" : redact(v)]),
    );
  }
  if (typeof obj === "string" && /^ory_at_/.test(obj)) return "[redacted]";
  return obj;
}
