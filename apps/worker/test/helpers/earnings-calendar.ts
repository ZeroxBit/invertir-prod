import {
  FINNHUB_CALENDAR_MAX_ROWS,
  FinnhubClient,
  type FinnhubCalendarEvent,
  type FinnhubDateRange,
  type FinnhubEarningsCalendar,
} from '@invertir/fundamentals';

import { utcDay, type DayRange } from '../../src/earnings-calendar/days';
import { isValidCalendarEvent } from '../../src/earnings-calendar/events';
import type { EarningsCalendarQueuePort } from '../../src/earnings-calendar/queue-port';
import type { EarningsCalendarSource } from '../../src/earnings-calendar/sources';
import type {
  CalendarSyncRow,
  EarningsCalendarStore,
  FailedClose,
  SaveRangeResult,
} from '../../src/earnings-calendar/store';

/** Clave falsa de Finnhub; los tests comprueban que no sale en ningún log. */
export const CALENDAR_TEST_API_KEY = 'fh_test_CALENDAR_SECRET_key_44d1';

/** Reloj de los tests del calendario: la ventana va del 18 nov 2026 al 10 mar 2027. */
export const CALENDAR_NOW = new Date('2026-12-09T15:00:00.000Z');

/** Un evento ya limpio, con valores por defecto válidos. */
export function event(
  symbol: string,
  date: string,
  overrides: Partial<FinnhubCalendarEvent> = {},
): FinnhubCalendarEvent {
  return {
    symbol,
    date,
    hour: 'amc',
    fiscalYear: 2026,
    fiscalQuarter: 4,
    epsEstimate: 1.2,
    epsActual: null,
    revenueEstimate: 1_000_000_000,
    revenueActual: null,
    ...overrides,
  };
}

/** `count` eventos de empresas distintas (`P0001`, `P0002`...) en un mismo día. */
export function eventsOnDay(date: string, count: number, prefix = 'P'): FinnhubCalendarEvent[] {
  return Array.from({ length: count }, (_, index) =>
    event(`${prefix}${String(index + 1).padStart(4, '0')}`, date),
  );
}

// ---------------------------------------------------------------------------------------------
// Fuente falsa
// ---------------------------------------------------------------------------------------------

/** Respuesta programada de una petición: lo que devuelve o el error que lanza. */
export type CalendarResponse = FinnhubEarningsCalendar | Error | undefined;

/**
 * `EarningsCalendarSource` en memoria que se comporta como Finnhub: devuelve los eventos de su
 * `world` dentro del rango pedido y, si llegan al tope (`cap`), se queda con los de fecha más lejana
 * y marca `truncated`. Un manejador programable sustituye la respuesta de una petición concreta.
 */
export class FakeCalendarSource implements EarningsCalendarSource {
  /** Peticiones recibidas, en orden. */
  readonly calls: DayRange[] = [];
  world: FinnhubCalendarEvent[] = [];
  cap: number = FINNHUB_CALENDAR_MAX_ROWS;
  /** Si devuelve algo (no `undefined`), eso es la respuesta; si no, la del `world`. */
  handler:
    ((range: DayRange, call: number) => CalendarResponse | Promise<CalendarResponse>) | undefined;

  constructor(world: FinnhubCalendarEvent[] = []) {
    this.world = world;
  }

  /** Cuántas peticiones tuvieron exactamente este rango. */
  callsOf(from: string, to: string): number {
    return this.calls.filter((call) => call.from === from && call.to === to).length;
  }

  async getEarningsCalendar(range: FinnhubDateRange): Promise<FinnhubEarningsCalendar> {
    const days = { from: utcDay(range.from), to: utcDay(range.to) };
    this.calls.push(days);
    const scripted = await this.handler?.(days, this.calls.length);
    if (scripted instanceof Error) throw scripted;
    if (scripted) return scripted;

    const inRange = this.world
      .filter((item) => item.date >= days.from && item.date <= days.to)
      .sort((a, b) => a.date.localeCompare(b.date) || a.symbol.localeCompare(b.symbol));
    const truncated = inRange.length >= this.cap;
    const rows = truncated ? inRange.slice(-this.cap) : inRange;
    return { events: rows.map((item) => ({ ...item })), received: rows.length, truncated };
  }
}

// ---------------------------------------------------------------------------------------------
// Cola falsa
// ---------------------------------------------------------------------------------------------

/** `EarningsCalendarQueuePort` en memoria. */
export class FakeCalendarQueue implements EarningsCalendarQueuePort {
  passes = 0;
  schedulers = 0;
  failWith: Error | undefined;
  /** Lo que ocurrió, en orden (`scheduler`, `pass`). */
  readonly events: string[] = [];

  async enqueuePass(): Promise<boolean> {
    if (this.failWith) throw this.failWith;
    this.passes++;
    this.events.push('pass');
    return true;
  }

  async ensureScheduler(): Promise<void> {
    if (this.failWith) throw this.failWith;
    this.schedulers++;
    this.events.push('scheduler');
  }
}

// ---------------------------------------------------------------------------------------------
// Almacén en memoria
// ---------------------------------------------------------------------------------------------

/** `EarningsCalendarStore` en memoria con la misma semántica que el de Prisma. */
export class FakeCalendarStore implements EarningsCalendarStore {
  /** Filas guardadas por `símbolo|día`. */
  readonly rows = new Map<string, FinnhubCalendarEvent>();
  sync: CalendarSyncRow | undefined;
  /** Estados por los que pasó la fila de estado, en orden. */
  readonly statusLog: string[] = [];
  readonly replaceCalls: Array<{ range: DayRange; count: number }> = [];
  readonly deleteBeforeCalls: string[] = [];
  readonly finishCalls: Array<{ now: Date; window: DayRange; retentionFloor: string }> = [];
  failReplaceWith: Error | undefined;
  failDeleteWith: Error | undefined;
  failFinishWith: Error | undefined;
  failCloseWith: Error | undefined;
  now = CALENDAR_NOW;

  /** Escribe directamente la fila de estado. */
  setSync(row: Partial<CalendarSyncRow>): void {
    this.sync = {
      status: 'pending',
      message: null,
      fetchedAt: null,
      coveredFrom: null,
      coveredTo: null,
      updatedAt: this.now,
      ...this.sync,
      ...row,
    };
  }

  put(...events: FinnhubCalendarEvent[]): void {
    for (const item of events) this.rows.set(`${item.symbol}|${item.date}`, item);
  }

  /** Filas guardadas, por fecha y símbolo. */
  list(): FinnhubCalendarEvent[] {
    return [...this.rows.values()].sort(
      (a, b) => a.date.localeCompare(b.date) || a.symbol.localeCompare(b.symbol),
    );
  }

  datesOf(symbol: string): string[] {
    return this.list()
      .filter((item) => item.symbol === symbol)
      .map((item) => item.date);
  }

  private patch(patch: Partial<CalendarSyncRow>, now: Date): void {
    this.sync = {
      status: 'pending',
      message: null,
      fetchedAt: null,
      coveredFrom: null,
      coveredTo: null,
      ...this.sync,
      ...patch,
      updatedAt: now,
    };
    this.statusLog.push(this.sync.status);
  }

  async getSync(): Promise<CalendarSyncRow | undefined> {
    return this.sync;
  }

  async markLoading(now: Date): Promise<void> {
    if (this.sync?.status === 'ready') return;
    this.patch({ status: 'loading', message: null }, now);
  }

  async countInRange(range: DayRange): Promise<number> {
    return this.list().filter((item) => item.date >= range.from && item.date <= range.to).length;
  }

  async replaceRange(input: {
    range: DayRange;
    events: readonly FinnhubCalendarEvent[];
  }): Promise<SaveRangeResult> {
    if (this.failReplaceWith) throw this.failReplaceWith;
    const { range, events } = input;
    for (const [key, item] of this.rows) {
      if (item.date >= range.from && item.date <= range.to) this.rows.delete(key);
    }
    let inserted = 0;
    let rejected = 0;
    for (const item of events) {
      if (!isValidCalendarEvent(item, range)) {
        rejected++;
        continue;
      }
      this.rows.set(`${item.symbol}|${item.date}`, { ...item });
      inserted++;
    }
    this.replaceCalls.push({ range, count: events.length });
    return { inserted, rejected };
  }

  async deleteBefore(day: string): Promise<number> {
    if (this.failDeleteWith) throw this.failDeleteWith;
    this.deleteBeforeCalls.push(day);
    let deleted = 0;
    for (const [key, item] of this.rows) {
      if (item.date < day) {
        this.rows.delete(key);
        deleted++;
      }
    }
    return deleted;
  }

  async finishOk(input: { now: Date; window: DayRange; retentionFloor: string }): Promise<void> {
    if (this.failFinishWith) throw this.failFinishWith;
    this.finishCalls.push(input);
    const previous = this.sync?.coveredFrom ?? input.window.from;
    const lowest = previous < input.window.from ? previous : input.window.from;
    this.patch(
      {
        status: 'ready',
        message: null,
        fetchedAt: input.now,
        coveredFrom: lowest > input.retentionFloor ? lowest : input.retentionFloor,
        coveredTo: input.window.to,
      },
      input.now,
    );
  }

  async closeFailed(close: FailedClose): Promise<void> {
    if (this.failCloseWith) throw this.failCloseWith;
    this.patch({ status: close.status, message: close.message }, close.now);
  }

  async markUnavailable(message: string, now: Date): Promise<void> {
    if (this.sync?.status === 'unavailable' && this.sync.message === message) return;
    this.patch({ status: 'unavailable', message }, now);
  }

  async restoreUnavailable(message: string, now: Date): Promise<number> {
    if (this.sync?.status !== 'unavailable' || this.sync.message !== message) return 0;
    this.patch({ status: 'pending', message: null }, now);
    return 1;
  }
}

// ---------------------------------------------------------------------------------------------
// Cliente real de Finnhub con un `fetch` simulado
// ---------------------------------------------------------------------------------------------

/** Una fila cruda de `/calendar/earnings`, como la manda Finnhub. */
export interface RawCalendarRow {
  symbol: string;
  date: string;
  hour: string;
  quarter: number | null;
  year: number | null;
  epsEstimate: number | null;
  epsActual: number | null;
  revenueEstimate: number | null;
  revenueActual: number | null;
}

/** Una fila cruda con valores por defecto válidos. */
export function rawRow(
  symbol: string,
  date: string,
  overrides: Partial<RawCalendarRow> = {},
): RawCalendarRow {
  return {
    symbol,
    date,
    hour: 'amc',
    quarter: 4,
    year: 2026,
    epsEstimate: 1.2,
    epsActual: null,
    revenueEstimate: 1_000_000_000,
    revenueActual: null,
    ...overrides,
  };
}

/** `count` filas crudas de empresas distintas en un mismo día. */
export function rawRowsOnDay(date: string, count: number, prefix = 'P'): RawCalendarRow[] {
  return Array.from({ length: count }, (_, index) =>
    rawRow(`${prefix}${String(index + 1).padStart(4, '0')}`, date),
  );
}

/** Opciones del `fetch` simulado del calendario. */
export interface CalendarStubOptions {
  /** Filas que "tiene Finnhub". */
  world?: RawCalendarRow[];
  /** Reloj del cliente (también el de su limitador de 50 peticiones por minuto). */
  now?: () => number;
  /** Estado HTTP con el que falla toda petición. */
  failStatus?: number;
}

/**
 * Cliente REAL de Finnhub (el mismo código que corre en producción: validación del rango, limpieza,
 * duplicados, `truncated`) alimentado por un `world` de filas crudas, sin red. Como Finnhub, filtra por
 * `from` y `to` y, si hay más de 1,500, se queda con las 1,500 de fecha más lejana.
 */
export function createCalendarStub(options: CalendarStubOptions = {}) {
  const calls: DayRange[] = [];
  const tokens = new Set<string>();
  let world = options.world ?? [];
  let failStatus = options.failStatus;
  /** Si devuelve una respuesta, sustituye a la del `world`. */
  let override: ((range: DayRange, call: number) => Response | undefined) | undefined;

  const stub = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    const token = new Headers(init?.headers).get('x-finnhub-token');
    if (token) tokens.add(token);
    const range = {
      from: url.searchParams.get('from') ?? '',
      to: url.searchParams.get('to') ?? '',
    };
    calls.push(range);
    const replaced = override?.(range, calls.length);
    if (replaced) return replaced;
    if (failStatus) return new Response('error', { status: failStatus });

    const inRange = world
      .filter((row) => row.date >= range.from && row.date <= range.to)
      .sort((a, b) => a.date.localeCompare(b.date));
    const rows = inRange.slice(-FINNHUB_CALENDAR_MAX_ROWS);
    return new Response(JSON.stringify({ earningsCalendar: rows }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  const client = new FinnhubClient({
    apiKey: CALENDAR_TEST_API_KEY,
    fetch: stub as typeof fetch,
    now: options.now ?? (() => CALENDAR_NOW.getTime()),
  });
  return {
    client,
    calls,
    tokens,
    callsOf: (from: string, to: string) =>
      calls.filter((call) => call.from === from && call.to === to).length,
    setWorld(rows: RawCalendarRow[]): void {
      world = rows;
    },
    setFailStatus(status: number | undefined): void {
      failStatus = status;
    },
    setOverride(fn: typeof override): void {
      override = fn;
    },
  };
}
