import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().int().positive().default(3000),
  APP_URL: z.string().url().default("http://localhost:3000"),
  DATABASE_URL: z.string().min(1),
  /** 32 bytes en base64. Genera uno con: openssl rand -base64 32 */
  ENCRYPTION_KEY: z.string().min(40),
  DERIV_CLIENT_ID: z.string().min(1).optional(),
  DERIV_REDIRECT_URI: z.string().url().optional(),
  DERIV_SCOPES: z.string().default("trade"),
  DERIV_AUTH_URL: z.string().url().default("https://auth.deriv.com/oauth2/auth"),
  DERIV_TOKEN_URL: z.string().url().default("https://auth.deriv.com/oauth2/token"),
  DERIV_API_BASE: z.string().url().default("https://api.derivws.com"),
  DERIV_PUBLIC_WS: z.string().default("wss://api.derivws.com/trading/v1/options/ws/public"),
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_MODEL: z.string().default("gpt-5-mini"),
  OPENAI_TRANSCRIBE_MODEL: z.string().default("gpt-4o-mini-transcribe"),
  /** Las cuentas reales están bloqueadas hasta que esta variable sea "true". */
  ALLOW_REAL_TRADING: z.enum(["true", "false"]).default("false"),
});

export type Env = z.infer<typeof schema>;

let cached: Env | null = null;

export function env(): Env {
  if (cached) return cached;
  const src: Record<string, string | undefined> = { ...process.env };
  // En Render, la URL pública llega en RENDER_EXTERNAL_URL.
  if (!src.APP_URL && src.RENDER_EXTERNAL_URL) src.APP_URL = src.RENDER_EXTERNAL_URL;
  // Si no se indica, el redirect URI de Deriv es <APP_URL>/api/deriv/callback.
  if (!src.DERIV_REDIRECT_URI && src.APP_URL) src.DERIV_REDIRECT_URI = new URL("/api/deriv/callback", src.APP_URL).toString();
  const parsed = schema.safeParse(src);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Configuración inválida. Revisa .env (ver .env.example):\n${issues}`);
  }
  cached = parsed.data;
  return cached;
}

export function derivConfigured(): boolean {
  const e = env();
  return Boolean(e.DERIV_CLIENT_ID && e.DERIV_REDIRECT_URI);
}
