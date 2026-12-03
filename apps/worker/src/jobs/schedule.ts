import { JOB_NAMES, type JobData, type JobName } from '../constants';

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
    {
      id: 'daily-sync-markets',
      repeat: { pattern: '15 22 * * *', tz: 'UTC' },
      name: JOB_NAMES.dailySync,
      data: { scope: 'markets' },
    },
    {
      id: 'daily-sync-irish',
      repeat: { pattern: '0 7 * * *', tz: 'UTC' },
      name: JOB_NAMES.dailySync,
      data: { scope: 'irish' },
    },
  ];
}
