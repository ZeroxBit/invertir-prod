/** Reloj inyectable: devuelve el instante actual como milisegundos Unix o como `Date`. */
export type Clock = () => number | Date;

/** Espera inyectable: resuelve pasados `ms` milisegundos. */
export type Sleep = (ms: number) => Promise<void>;

/** Opciones de {@link RequestLimiter}. */
export interface RequestLimiterOptions {
  /**
   * Peticiones permitidas en cada ventana deslizante de `windowMs`. Sin él, no hay límite por
   * ventana (solo el intervalo mínimo).
   */
  maxRequests?: number;
  /** Duración de la ventana, en ms (por defecto 60 000: un minuto). */
  windowMs?: number;
  /** Tiempo mínimo, en ms, entre dos concesiones consecutivas (por defecto 0: sin pausa). */
  minIntervalMs?: number;
  /** Reloj; por defecto, `Date.now`. */
  now?: Clock;
  /** Espera; por defecto, un `setTimeout`. */
  sleep?: Sleep;
}

const defaultSleep: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Convierte la lectura de un reloj a milisegundos Unix. */
export function clockToMs(value: number | Date): number {
  return typeof value === 'number' ? value : value.getTime();
}

/**
 * Limitador de peticiones con una ventana deslizante y un intervalo mínimo entre peticiones. Las
 * peticiones se atienden en orden de llegada y `acquire` espera (con `sleep`) lo necesario.
 *
 * - SEC: `{ minIntervalMs: 200 }` (como mucho 5 por segundo).
 * - Finnhub: `{ maxRequests: 50, windowMs: 60_000 }`.
 *
 * El contador vive en memoria: se pierde al reiniciar el proceso y no se comparte entre procesos.
 */
export class RequestLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly minIntervalMs: number;
  private readonly now: Clock;
  private readonly sleep: Sleep;
  /** Instantes (ms) de las últimas concesiones dentro de la ventana, de la más antigua a la más reciente. */
  private readonly grants: number[] = [];
  private lastGrantMs = Number.NEGATIVE_INFINITY;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(options: RequestLimiterOptions = {}) {
    const {
      maxRequests = Number.POSITIVE_INFINITY,
      windowMs = 60_000,
      minIntervalMs = 0,
    } = options;
    if (
      maxRequests !== Number.POSITIVE_INFINITY &&
      (!Number.isInteger(maxRequests) || maxRequests <= 0)
    ) {
      throw new RangeError('maxRequests debe ser un entero positivo');
    }
    if (!Number.isFinite(windowMs) || windowMs <= 0) {
      throw new RangeError('windowMs debe ser un número positivo');
    }
    if (!Number.isFinite(minIntervalMs) || minIntervalMs < 0) {
      throw new RangeError('minIntervalMs debe ser un número no negativo');
    }
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
    this.minIntervalMs = minIntervalMs;
    this.now = options.now ?? Date.now;
    this.sleep = options.sleep ?? defaultSleep;
  }

  /** Resuelve cuando se puede hacer una petición y la cuenta contra los límites. */
  acquire(): Promise<void> {
    const result = this.queue.then(() => this.take());
    this.queue = result.catch(() => undefined);
    return result;
  }

  private async take(): Promise<void> {
    for (;;) {
      const nowMs = clockToMs(this.now());
      while (this.grants.length > 0 && (this.grants[0] as number) <= nowMs - this.windowMs) {
        this.grants.shift();
      }
      const intervalWait = this.lastGrantMs + this.minIntervalMs - nowMs;
      if (intervalWait > 0) {
        await this.sleep(intervalWait);
        continue;
      }
      if (this.grants.length >= this.maxRequests) {
        const oldest = this.grants[0] as number;
        await this.sleep(Math.max(1, oldest + this.windowMs - nowMs));
        continue;
      }
      this.grants.push(nowMs);
      this.lastGrantMs = nowMs;
      return;
    }
  }
}
