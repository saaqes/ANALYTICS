/**
 * Next.js empaqueta las rutas por separado del servidor personalizado; para compartir
 * estado (conexiones WebSocket, motores) se guarda en globalThis.
 */
export function singleton<T>(key: string, factory: () => T): T {
  const g = globalThis as unknown as Record<string, unknown>;
  const k = `__analytics_${key}`;
  if (!(k in g)) g[k] = factory();
  return g[k] as T;
}

/** Mutex asíncrono por clave (serializa compras por usuario). */
export class KeyedMutex {
  private tails = new Map<string, Promise<void>>();
  async run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.tails.get(key) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((r) => (release = r));
    const tail = prev.then(() => next);
    this.tails.set(key, tail);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.tails.get(key) === tail) this.tails.delete(key);
    }
  }
}
