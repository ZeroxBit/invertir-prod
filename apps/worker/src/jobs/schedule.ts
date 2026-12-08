import { getNextMillis } from 'bullmq';

import { JOB_NAMES, type DailySyncScope, type JobData, type JobName } from '../constants';

/** Cuándo se repite un job: un cron (en `tz`) o un intervalo en milisegundos. */
export interface RepeatSpec {
  pattern?: string;
  tz?: string;
  every?: number;
  /** Primera ejecución no antes de esta fecha (con `every`, retrasa la ejecución inmediata). */
  startDate?: Date;
}

/** Job periódico: se registra como *job scheduler* de BullMQ. */
export interface SchedulerDefinition {
  /** Identificador del scheduler: registrar el mismo id otra vez lo actualiza, no lo duplica. */
  id: string;
  repeat: RepeatSpec;
  name: JobName;
  data?: JobData;
}

/** Entrada de {@link buildSchedulers}. */
export interface ScheduleConfig {
  quotePollIntervalSeconds: number;
  intradaySyncIntervalSeconds: number;
}

/**
 * Los `daily-sync` periódicos, uno por ámbito. Es la ÚNICA definición de su hora: `buildSchedulers`
 * los registra tal cual y `lastScheduledRun` calcula con su mismo patrón cuándo tocó la última vez.
 */
export const DAILY_SYNC_SCHEDULERS: Readonly<Record<DailySyncScope, SchedulerDefinition>> = {
  markets: {
    id: 'daily-sync-markets',
    repeat: { pattern: '15 22 * * *', tz: 'UTC' },
    name: JOB_NAMES.dailySync,
    data: { scope: 'markets' },
  },
  irish: {
    id: 'daily-sync-irish',
    repeat: { pattern: '0 7 * * *', tz: 'UTC' },
    name: JOB_NAMES.dailySync,
    // `force`: la programada reintenta incluso los ETF frenados por fallos recientes (1 petición al día).
    data: { scope: 'irish', force: true },
  },
};

/**
 * Jobs periódicos del worker (las horas de los cron son UTC):
 *
 * - `catalog-sync`: a diario a las 06:00.
 * - `quotes-poll`: cada `QUOTE_POLL_INTERVAL_SECONDS`.
 * - `intraday-sync`: cada `INTRADAY_SYNC_INTERVAL_SECONDS`.
 * - `daily-sync` de mercados: a las 22:15 (tras el cierre de EE.UU., 21:00 o 20:00 UTC).
 * - `daily-sync` de ETF irlandeses: a las 07:00 (Londres y Xetra abren a las 08:00; Alpha Vantage
 *   ya tiene la sesión del día anterior).
 */
export function buildSchedulers(config: ScheduleConfig): SchedulerDefinition[] {
  return [
    {
      id: 'catalog-sync',
      repeat: { pattern: '0 6 * * *', tz: 'UTC' },
      name: JOB_NAMES.catalogSync,
    },
    {
      id: 'quotes-poll',
      repeat: { every: config.quotePollIntervalSeconds * 1000 },
      name: JOB_NAMES.quotesPoll,
    },
    {
      id: 'intraday-sync',
      repeat: { every: config.intradaySyncIntervalSeconds * 1000 },
      name: JOB_NAMES.intradaySync,
    },
    DAILY_SYNC_SCHEDULERS.markets,
    DAILY_SYNC_SCHEDULERS.irish,
  ];
}

/** Cuánto se mira hacia atrás para encontrar la última ejecución de un cron (8 días, más que su periodo habitual). */
const LOOKBACK_MS = 8 * 24 * 3_600_000;

/**
 * Última hora (igual o anterior a `now`) a la que le tocaba correr a un job con un cron, calculada con
 * el mismo cálculo de BullMQ que decide cuándo corre de verdad (`getNextMillis`, con el patrón y la
 * zona horaria de la definición): no hay una hora copiada a mano. `undefined` si el job no es un cron
 * o no tuvo ninguna ejecución en los 8 últimos días.
 *
 * Un job con cron se ejecuta todos los días que el patrón diga; `15 22 * * *` también sábados y
 * domingos, así que un viernes perdido y un sábado perdido son, para quien arranca el domingo, la
 * misma «última hora programada»: el sábado.
 */
export function lastScheduledRun(repeat: RepeatSpec, now: Date): Date | undefined {
  if (repeat.pattern === undefined) return undefined;
  const options = { pattern: repeat.pattern, ...(repeat.tz ? { tz: repeat.tz } : {}) };
  let last: number | undefined;
  let cursor = now.getTime() - LOOKBACK_MS;
  for (;;) {
    const next = getNextMillis(cursor, options);
    if (next === undefined || next <= cursor || next > now.getTime())
      return last === undefined ? undefined : new Date(last);
    last = next;
    cursor = next;
  }
}
