/**
 * Limitador de ventana deslizante en memoria. Adecuado para una sola instancia;
 * para varias réplicas sustitúyelo por Redis (ver README).
 */
const g = globalThis as unknown as { __rl?: Map<string, number[]> };
const buckets: Map<string, number[]> = (g.__rl ??= new Map<string, number[]>());

export function rateLimit(key: string, limit: number, windowMs: number): { ok: boolean; retryAfterMs: number } {
  const now = Date.now();
  const arr = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (arr.length >= limit) {
    buckets.set(key, arr);
    return { ok: false, retryAfterMs: windowMs - (now - arr[0]!) };
  }
  arr.push(now);
  buckets.set(key, arr);
  return { ok: true, retryAfterMs: 0 };
}
