/** Opciones de {@link TtlCache}. */
export interface TtlCacheOptions {
  /** Vida de cada entrada, en milisegundos. */
  ttlMs: number;
  /** Número máximo de entradas: al superarlo se descarta la que lleva más tiempo sin usarse. */
  maxEntries: number;
  /** Reloj en milisegundos; en los tests, uno controlable. */
  now?: () => number;
}

interface Entry<V> {
  value: V;
  expiresAt: number;
}

/**
 * Caché en memoria con caducidad y tamaño acotado.
 *
 * - Una entrada caduca `ttlMs` después de guardarse (guardarla de nuevo reinicia el plazo).
 * - Con `maxEntries` entradas, guardar una nueva descarta primero las caducadas y, si sigue sin
 *   haber sitio, la que lleva más tiempo sin leerse ni escribirse (LRU).
 * - Los valores no se copian: quien los lee no debe modificarlos.
 */
export class TtlCache<V> {
  // El orden de inserción de `Map` es el de uso: la primera clave es la menos reciente.
  private readonly entries = new Map<string, Entry<V>>();
  private readonly now: () => number;

  constructor(private readonly options: TtlCacheOptions) {
    if (!(options.ttlMs > 0) || !Number.isInteger(options.maxEntries) || options.maxEntries < 1) {
      throw new RangeError('TtlCache: ttlMs debe ser > 0 y maxEntries un entero >= 1');
    }
    this.now = options.now ?? Date.now;
  }

  /** Valor guardado, o `undefined` si no hay o ha caducado. Leerlo lo marca como el más reciente. */
  get(key: string): V | undefined {
    const entry = this.entries.get(key);
    if (entry === undefined) return undefined;
    if (entry.expiresAt <= this.now()) {
      this.entries.delete(key);
      return undefined;
    }
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  /** Guarda un valor y reinicia su plazo de caducidad. */
  set(key: string, value: V): void {
    this.entries.delete(key);
    if (this.entries.size >= this.options.maxEntries) {
      this.purgeExpired();
    }
    while (this.entries.size >= this.options.maxEntries) {
      const oldest = this.entries.keys().next();
      if (oldest.done) break;
      this.entries.delete(oldest.value);
    }
    this.entries.set(key, { value, expiresAt: this.now() + this.options.ttlMs });
  }

  /** Número de entradas guardadas (algunas pueden haber caducado sin haberse retirado aún). */
  get size(): number {
    return this.entries.size;
  }

  /** Vacía la caché. */
  clear(): void {
    this.entries.clear();
  }

  private purgeExpired(): void {
    const now = this.now();
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt <= now) this.entries.delete(key);
    }
  }
}
