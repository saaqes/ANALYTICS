import { z } from "zod";
import { authed } from "@/lib/server/http";
import { query } from "@/lib/server/db";
import { audit } from "@/lib/server/audit";

const schema = z.object({
  realTradingEnabled: z.boolean().optional(),
  preferences: z
    .object({
      theme: z.enum(["dark", "light"]).optional(),
      voiceName: z.string().max(200).optional(),
      voiceRate: z.number().min(0.5).max(2).optional(),
      lang: z.enum(["es", "en"]).optional(),
      speak: z.boolean().optional(),
      defaultSymbol: z.string().regex(/^\w{2,30}$/).optional(),
    })
    .optional(),
});

export const PUT = authed({ name: "settings", limit: 30, schema }, async ({ user, body, ip }) => {
  if (body.realTradingEnabled !== undefined) {
    await query(
      `INSERT INTO user_settings (user_id, real_trading_enabled) VALUES ($1,$2)
       ON CONFLICT (user_id) DO UPDATE SET real_trading_enabled=EXCLUDED.real_trading_enabled, updated_at=now()`,
      [user.id, body.realTradingEnabled],
    );
    await audit(user.id, "settings.real_trading", { enabled: body.realTradingEnabled }, ip);
  }
  if (body.preferences) {
    await query(
      `INSERT INTO user_settings (user_id, preferences) VALUES ($1,$2)
       ON CONFLICT (user_id) DO UPDATE SET preferences = user_settings.preferences || EXCLUDED.preferences, updated_at=now()`,
      [user.id, JSON.stringify(body.preferences)],
    );
  }
  return { ok: true };
});
