import { MarketDataError } from './errors';

/** Reloj inyectable: devuelve el instante actual como milisegundos Unix o como `Date`. */
export type Clock = () => number | Date;

/** Espera inyectable: resuelve pasados `ms` milisegundos. */
export type Sleep = (ms: number) => Promise<void>;

/** Opciones de {@link CreditLimiter}. */
export interface CreditLimiterOptions {
  /** Créditos permitidos por minuto de reloj (8 en el plan gratuito de Twelve Data). */
  perMinute: number;
  /** Créditos permitidos por día UTC (800 en el plan gratuito de Twelve Data). */
  perDay: number;
  /** Reloj; por defecto, `Date.now`. */
  now?: Clock;
  /** Espera; por defecto, un `setTimeout`. */
  sleep?: Sleep;
  /**
   * Tiempo mínimo, en ms, entre dos concesiones consecutivas (por defecto 0: sin pausa). Sirve
   * para proveedores con un límite por segundo, como Alpha Vantage (1 petición/s).
   */
  minIntervalMs?: number;
}

/** Créditos consumidos y disponibles en las ventanas en curso. */
export interface CreditUsage {
  /** Créditos consumidos en el minuto de reloj actual. */
  minuteUsed: number;
  /** Límite por minuto. */
  minuteLimit: number;
  /** Créditos consumidos en el día UTC actual. */
  dayUsed: number;
  /** Límite por día. */
  dayLimit: number;
}

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

const defaultSleep: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Convierte la lectura de un reloj a milisegundos Unix. */
export function clockToMs(value: number | Date): number {
  return typeof value === 'number' ? value : value.getTime();
}

function assertLimit(name: string, value: number): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new RangeError(`${name} debe ser un entero positivo`);
  }
}

/**
 * Limitador de créditos de API con dos ventanas: por minuto y por día.
 *
 * - La ventana del minuto está alineada al minuto de reloj (:00 a :59), como la de Twelve Data,
 *   y no es una ventana deslizante. Si no quedan créditos, {@link CreditLimiter.acquire} espera
 *   al inicio del minuto siguiente.
 * - La ventana del día se reinicia a las 00:00 UTC. Si el cupo diario no alcanza, `acquire` lanza
 *   `budget_exhausted` (no reintentable) en lugar de esperar horas.
 * - Opcionalmente, `minIntervalMs` separa las concesiones consecutivas al menos ese tiempo.
 * - Las peticiones se atienden en orden de llegada.
 *
 * El contador vive en memoria: se pierde al reiniciar el proceso y no se comparte entre procesos.
 */
export class CreditLimiter {
  /** Créditos permitidos por minuto. */
  readonly perMinute: number;
  /** Créditos permitidos por día. */
  readonly perDay: number;

  private readonly now: Clock;
  private readonly sleep: Sleep;
  private readonly minIntervalMs: number;
  private lastGrantMs = Number.NEGATIVE_INFINITY;
  private minuteWindow = Number.NaN;
  private minuteUsed = 0;
  private dayWindow = Number.NaN;
  private dayUsed = 0;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(options: CreditLimiterOptions) {
    assertLimit('perMinute', options.perMinute);
    assertLimit('perDay', options.perDay);
    this.perMinute = options.perMinute;
    this.perDay = options.perDay;
    this.now = options.now ?? Date.now;
    this.sleep = options.sleep ?? defaultSleep;
    const minIntervalMs = options.minIntervalMs ?? 0;
    if (!Number.isFinite(minIntervalMs) || minIntervalMs < 0) {
      throw new RangeError('minIntervalMs debe ser un número no negativo');
    }
    this.minIntervalMs = minIntervalMs;
  }

  /**
   * Reserva `cost` créditos y resuelve cuando se pueden gastar. Con `cost = 0` no consume nada y
   * resuelve de inmediato.
   *
   * @throws {MarketDataError} `budget_exhausted` si el cupo diario no alcanza, o `bad_request` si
   * `cost` supera el límite por minuto (nunca podría concederse).
   * @throws {RangeError} Si `cost` no es un entero no negativo.
   */
  acquire(cost: number): Promise<void> {
    if (!Number.isInteger(cost) || cost < 0) {
      return Promise.reject(new RangeError('El coste debe ser un entero no negativo'));
    }
    if (cost === 0) return Promise.resolve();
    if (cost > this.perMinute) {
      return Promise.reject(
        new MarketDataError(
          'bad_request',
          `La petición cuesta ${cost} créditos y el límite por minuto es ${this.perMinute}`,
        ),
      );
    }
    const result = this.queue.then(() => this.take(cost));
    this.queue = result.catch(() => undefined);
    return result;
  }

  /**
   * Sincroniza el contador del minuto actual con el que informa el proveedor (cabecera
   * `api-credits-used`). Solo lo sube: si otro proceso comparte la clave, no se subestima el
   * gasto. Un valor no válido se ignora.
   */
  observeMinuteUsed(used: number): void {
    if (!Number.isFinite(used) || used < 0) return;
    this.roll(clockToMs(this.now()));
    if (used > this.minuteUsed) this.minuteUsed = Math.floor(used);
  }

  /** Estado actual de las dos ventanas. */
  usage(): CreditUsage {
    this.roll(clockToMs(this.now()));
    return {
      minuteUsed: this.minuteUsed,
      minuteLimit: this.perMinute,
      dayUsed: this.dayUsed,
      dayLimit: this.perDay,
    };
  }

  private async take(cost: number): Promise<void> {
    for (;;) {
      const nowMs = clockToMs(this.now());
      this.roll(nowMs);
      if (this.dayUsed + cost > this.perDay) {
        throw new MarketDataError(
          'budget_exhausted',
          `Cupo diario de créditos agotado (${this.dayUsed} de ${this.perDay} usados; ` +
            `se reinicia a las 00:00 UTC)`,
          { retryable: false },
        );
      }
      const intervalWait = this.lastGrantMs + this.minIntervalMs - nowMs;
      if (intervalWait > 0) {
        await this.sleep(intervalWait);
        continue;
      }
      if (this.minuteUsed + cost <= this.perMinute) {
        this.minuteUsed += cost;
        this.dayUsed += cost;
        this.lastGrantMs = nowMs;
        return;
      }
      const nextMinuteStart = (this.minuteWindow + 1) * MINUTE_MS;
      await this.sleep(Math.max(0, nextMinuteStart - nowMs));
    }
  }

  /** Reinicia los contadores cuyas ventanas ya terminaron. */
  private roll(nowMs: number): void {
    const minute = Math.floor(nowMs / MINUTE_MS);
    if (minute !== this.minuteWindow) {
      this.minuteWindow = minute;
      this.minuteUsed = 0;
    }
    const day = Math.floor(nowMs / DAY_MS);
    if (day !== this.dayWindow) {
      this.dayWindow = day;
      this.dayUsed = 0;
    }
  }
}
