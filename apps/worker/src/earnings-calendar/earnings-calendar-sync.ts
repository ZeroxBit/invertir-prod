import type { FinnhubEarningsCalendar } from '@invertir/fundamentals';

import { counted } from '../common/plural';
import {
  EARNINGS_CALENDAR_CHUNK_DAYS,
  EARNINGS_CALENDAR_EMPTY_RETRY_MS,
  EARNINGS_CALENDAR_FRESH_MS,
} from '../constants';
import { describeFinnhubError, type AttemptInfo } from '../finnhub/errors';
import type { JobLogger } from '../jobs/types';
import {
  calendarWindow,
  dayCount,
  dayToDate,
  halve,
  retentionFloor,
  shortDay,
  splitIntoChunks,
  utcDay,
  type DayRange,
} from './days';
import { prepareEvents } from './events';
import { MSG_NO_KEY, finalFailureFor, isRetryable } from './messages';
import type { EarningsCalendarSource } from './sources';
import type { CalendarSyncRow, EarningsCalendarStore } from './store';

/** Lo que pasó en una pasada, para el resumen del log y los tests. */
export interface CalendarOutcome {
  /** Estado en que queda el calendario, o `skipped` si no tocaba descargar. */
  status: 'ready' | 'unavailable' | 'error' | 'skipped';
  /** Filas guardadas en la BD. */
  events: number;
  /** Peticiones a Finnhub (cada trozo, cada mitad y cada nueva pregunta ante un vacío). */
  requests: number;
  /** Trozos que llegaron al tope de filas y se partieron en dos. */
  splits: number;
  /** Trozos de un día que siguen truncados (se aceptan tal cual). */
  truncatedDays: string[];
  /** Trozos que vinieron vacíos con filas guardadas y no se tocaron. */
  keptEmpty: DayRange[];
  /** Filas borradas por la retención. */
  deleted: number;
  /** Motivo, si no se hizo nada. */
  detail?: string;
}

/** Dependencias de {@link EarningsCalendarRunner}. */
export interface EarningsCalendarDeps {
  store: EarningsCalendarStore;
  /** `null` si falta `FINNHUB_API_KEY`: el calendario queda `unavailable` sin salir a la red. */
  source: EarningsCalendarSource | null;
  logger: JobLogger;
  now: () => Date;
  /** Espera entre las dos preguntas ante un trozo vacío; sustituible en los tests. */
  sleep?: (ms: number) => Promise<void>;
}

const realSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Descarga el calendario de resultados de EE.UU. de Finnhub y lo guarda en `earnings_calendar`.
 *
 * - Solo descarga si toca: `fetched_at` nulo o de hace más de 55 minutos, o un estado que no sea
 *   `ready` (un `loading` que quedó a medias, un `error`). Así ni un reinicio del worker ni el
 *   reintento de un job repiten peticiones de un calendario al día. Un `unavailable` por un fallo
 *   definitivo (el plan no lo incluye) reciente tampoco se repite.
 * - La ventana va de hoy − 21 días a hoy + 91 (días UTC) y se pide en trozos de 14 días. Un trozo que
 *   vuelve con `truncated` (Finnhub llegó a su tope de 1,500 filas y perdió las primeras fechas) se
 *   parte en dos mitades que se piden de nuevo, recursivamente, hasta 1 día. Un día que sigue
 *   truncado se acepta y se avisa.
 * - Cada trozo SUSTITUYE lo guardado en sus fechas, en una transacción: así un cambio de fecha no
 *   deja la fila vieja. Si un trozo viene vacío y la BD tenía filas en esas fechas, se espera 2 s y
 *   se pregunta otra vez; si sigue vacío, NO se borra nada y se anota en el log.
 * - Al final se borra lo anterior a hoy − 90 días. Un fallo ahí no hace fallar el job.
 * - Estado (`earnings_calendar_sync`): `loading` al empezar solo si no estaba `ready` (la web no
 *   parpadea cada hora). Al terminar bien: `ready`, `fetched_at` y el rango cubierto. Un fallo
 *   reintentable relanza el job (la pasada entera es idempotente); en el último intento, o en uno
 *   definitivo, queda `unavailable` (`plan`, `bad_request`) o `error` (`auth` y el resto) con un
 *   mensaje para el usuario, nunca con el texto del proveedor, y conserva `fetched_at`, `covered_*`
 *   y los trozos que sí se guardaron.
 * - Sin clave de Finnhub no se hace ninguna petición: queda `unavailable`.
 */
export class EarningsCalendarRunner {
  constructor(private readonly deps: EarningsCalendarDeps) {}

  async run(attempt: AttemptInfo): Promise<CalendarOutcome> {
    const { store, source, logger, now } = this.deps;
    const startedAt = now();
    const outcome: CalendarOutcome = {
      status: 'skipped',
      events: 0,
      requests: 0,
      splits: 0,
      truncatedDays: [],
      keptEmpty: [],
      deleted: 0,
    };

    if (!source) {
      await store.markUnavailable(MSG_NO_KEY, startedAt);
      return { ...outcome, status: 'unavailable', detail: 'falta la clave de Finnhub' };
    }
    if (!isDue(await store.getSync(), startedAt)) {
      return { ...outcome, detail: 'descargado hace poco' };
    }

    const today = utcDay(startedAt);
    const window = calendarWindow(today);
    const floor = retentionFloor(today);

    await store.markLoading(now());
    let failure: { error: unknown } | undefined;
    try {
      for (const chunk of splitIntoChunks(window, EARNINGS_CALENDAR_CHUNK_DAYS)) {
        await this.downloadChunk(chunk, source, outcome);
      }
    } catch (error) {
      failure = { error };
    }

    // La retención va al final de cada pasada y un fallo aquí no hace fallar el job.
    try {
      outcome.deleted = await store.deleteBefore(floor);
    } catch (error) {
      logger.warn(
        `Calendario de resultados: no se pudieron borrar las filas antiguas: ${describeFinnhubError(error)}`,
      );
    }

    if (failure === undefined) {
      try {
        await store.finishOk({ now: now(), window, retentionFloor: floor });
      } catch (error) {
        failure = { error };
      }
    }
    if (failure !== undefined) return this.handleFailure(failure.error, attempt, outcome);

    outcome.status = 'ready';
    this.logPass(outcome, window);
    return outcome;
  }

  /**
   * Descarga un trozo y lo guarda. Si Finnhub lo devuelve truncado y abarca más de un día, lo parte
   * en dos mitades y descarga cada una (lo recibido de un trozo truncado se descarta: le faltan las
   * primeras fechas).
   */
  private async downloadChunk(
    range: DayRange,
    source: EarningsCalendarSource,
    outcome: CalendarOutcome,
  ): Promise<void> {
    const result = await this.request(range, source, outcome);
    if (result.truncated) {
      if (dayCount(range) > 1) {
        outcome.splits++;
        const [first, second] = halve(range);
        await this.downloadChunk(first, source, outcome);
        await this.downloadChunk(second, source, outcome);
        return;
      }
      // Un solo día y aun así llega al tope: no se puede partir más. Se acepta lo recibido.
      outcome.truncatedDays.push(range.from);
      this.deps.logger.warn(
        `Calendario de resultados: el ${shortDay(range.from)} sigue truncado con un solo día ` +
          `(${result.received} filas); se acepta tal cual`,
      );
    }
    await this.saveChunk(range, result, source, outcome);
  }

  /** Guarda un trozo (sustituyendo lo que hubiera en sus fechas), con la cautela de los trozos vacíos. */
  private async saveChunk(
    range: DayRange,
    result: FinnhubEarningsCalendar,
    source: EarningsCalendarSource,
    outcome: CalendarOutcome,
  ): Promise<void> {
    const { store, logger } = this.deps;
    let prepared = prepareEvents(result.events, range);

    if (prepared.events.length === 0) {
      // Un trozo vacío no se cree a la primera si la BD tenía filas en esas fechas: a veces Finnhub
      // responde 200 con una lista vacía de forma pasajera. Se pregunta UNA vez más.
      if ((await store.countInRange(range)) === 0) return; // nada que sustituir
      await (this.deps.sleep ?? realSleep)(EARNINGS_CALENDAR_EMPTY_RETRY_MS);
      const second = await this.request(range, source, outcome);
      prepared = prepareEvents(second.events, range);
      if (prepared.events.length === 0) {
        outcome.keptEmpty.push(range);
        logger.warn(
          `Calendario de resultados: ${rangeText(range)} viene vacío y la BD tiene filas ahí; ` +
            `no se borra nada`,
        );
        return;
      }
    }

    if (prepared.invalid > 0) {
      logger.warn(
        `Calendario de resultados: ${rangeText(range)}: se descartan ${prepared.invalid} filas ` +
          `que no cumplen las reglas de la BD`,
      );
    }
    const saved = await store.replaceRange({ range, events: prepared.events });
    outcome.events += saved.inserted;
    if (saved.rejected > 0) {
      logger.warn(
        `Calendario de resultados: ${rangeText(range)}: la BD descartó ${saved.rejected} filas por sus reglas`,
      );
    }
  }

  private async request(
    range: DayRange,
    source: EarningsCalendarSource,
    outcome: CalendarOutcome,
  ): Promise<FinnhubEarningsCalendar> {
    outcome.requests++;
    return source.getEarningsCalendar({ from: dayToDate(range.from), to: dayToDate(range.to) });
  }

  /**
   * Un fallo de la descarga: si es transitorio y quedan intentos, se relanza para que BullMQ reintente
   * con espera; si no, el calendario queda `unavailable` o `error` con un mensaje para el usuario.
   */
  private async handleFailure(
    error: unknown,
    attempt: AttemptInfo,
    outcome: CalendarOutcome,
  ): Promise<CalendarOutcome> {
    const { store, logger, now } = this.deps;
    if (isRetryable(error) && attempt.attempt < attempt.attempts) {
      logger.warn(
        `Calendario de resultados: la descarga falló (intento ${attempt.attempt} de ` +
          `${attempt.attempts}, se reintentará): ${describeFinnhubError(error)}`,
      );
      throw error;
    }
    logger.warn(`Calendario de resultados: la descarga falló: ${describeFinnhubError(error)}`);
    const failure = finalFailureFor(error);
    await store.closeFailed({ ...failure, now: now() });
    return { ...outcome, status: failure.status, detail: failure.message };
  }

  /** UNA línea por pasada: cuántas presentaciones, de qué fechas y con cuántas peticiones. */
  private logPass(outcome: CalendarOutcome, window: DayRange): void {
    const parts = [counted(outcome.requests, 'petición', 'peticiones')];
    if (outcome.splits > 0) parts.push(counted(outcome.splits, 'trozo partido', 'trozos partidos'));
    if (outcome.truncatedDays.length > 0) {
      parts.push(counted(outcome.truncatedDays.length, 'día truncado', 'días truncados'));
    }
    if (outcome.keptEmpty.length > 0) {
      parts.push(
        counted(outcome.keptEmpty.length, 'trozo vacío sin tocar', 'trozos vacíos sin tocar'),
      );
    }
    let line =
      `Calendario de resultados: ${outcome.events.toLocaleString('en-US')} presentaciones del ` +
      `${shortDay(window.from)} al ${shortDay(window.to)} (${parts.join(', ')})`;
    if (outcome.deleted > 0)
      line += `; ${outcome.deleted.toLocaleString('en-US')} antiguas borradas`;
    this.deps.logger.log(line);
  }
}

/** `del 18 nov al 24 nov`, o `el 18 nov` si es un día. */
function rangeText(range: DayRange): string {
  return range.from === range.to
    ? `el ${shortDay(range.from)}`
    : `del ${shortDay(range.from)} al ${shortDay(range.to)}`;
}

/**
 * ¿Hay que descargar? Si el estado no es `ready` (un `loading` que quedó a medias, un `error`, aún
 * `pending`), o si `fetched_at` es nulo o tiene más de 55 minutos. Salvo un `unavailable` por un fallo
 * definitivo hace menos de 55 minutos: repetirlo no cambiaría nada (la falta de clave se resuelve al
 * reiniciar con ella).
 */
function isDue(row: CalendarSyncRow | undefined, now: Date): boolean {
  if (!row) return true;
  if (
    row.status === 'unavailable' &&
    row.message !== MSG_NO_KEY &&
    now.getTime() - row.updatedAt.getTime() <= EARNINGS_CALENDAR_FRESH_MS
  ) {
    return false;
  }
  if (row.status !== 'ready') return true;
  return (
    row.fetchedAt === null || now.getTime() - row.fetchedAt.getTime() > EARNINGS_CALENDAR_FRESH_MS
  );
}
