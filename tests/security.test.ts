import { describe, expect, it } from "vitest";
import { createHash, randomBytes } from "node:crypto";
import { decrypt, encrypt, hashPassword, pkcePair, verifyPassword } from "@/lib/server/crypto";
import { redact } from "@/lib/server/audit";
import { csvCell } from "@/lib/server/trading/history";

const key = randomBytes(32).toString("base64");

describe("security", () => {
  it("encrypts tokens with AES-256-GCM and detects tampering", () => {
    const enc = encrypt("ory_at_secret", key);
    expect(enc).not.toContain("secret");
    expect(decrypt(enc, key)).toBe("ory_at_secret");
    const parts = enc.split(".");
    parts[3] = Buffer.from("tampered").toString("base64url");
    expect(() => decrypt(parts.join("."), key)).toThrow();
    expect(() => decrypt(enc, randomBytes(32).toString("base64"))).toThrow();
  });

  it("hashes passwords", async () => {
    const h = await hashPassword("correct horse battery");
    expect(await verifyPassword("correct horse battery", h)).toBe(true);
    expect(await verifyPassword("wrong", h)).toBe(false);
  });

  it("generates RFC 7636 PKCE pairs", () => {
    const { verifier, challenge } = pkcePair();
    expect(verifier.length).toBeGreaterThanOrEqual(43);
    expect(verifier.length).toBeLessThanOrEqual(128);
    expect(challenge).toBe(createHash("sha256").update(verifier).digest("base64url"));
  });

  it("redacts secrets from audit logs", () => {
    expect(redact({ access_token: "x", nested: { otp: "y", ok: 1 }, s: "ory_at_abc" })).toEqual({ access_token: "[redacted]", nested: { otp: "[redacted]", ok: 1 }, s: "[redacted]" });
  });

  it("neutralizes CSV formula injection", () => {
    expect(csvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvCell("-1.50")).toBe("-1.50");
    expect(csvCell('a,"b"')).toBe('"a,""b"""');
  });
});
