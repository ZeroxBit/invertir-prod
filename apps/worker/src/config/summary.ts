import {
  DEFAULT_CREDITS_PER_DAY,
  DEFAULT_CREDITS_PER_MINUTE,
  isIrishListed,
} from '@invertir/market-data';

import { redactUrl } from '../common/redact';
import { estimateTwelveDataBudget } from './budget';
import type { WorkerConfig } from './env.schema';

/** Lee un entero positivo de una variable de entorno; si no es válido usa el valor por defecto. */
function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value?.trim());
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

/** Líneas informativas y avisos del arranque. Nunca incluye claves ni credenciales de URL. */
export interface StartupSummary {
  lines: string[];
  warnings: string[];
}

/**
 * Resumen de la configuración para el log de arranque (sin secretos) y, con un proveedor real, la
 * estimación del gasto diario de créditos de Twelve Data con sus avisos.
 */
export function buildStartupSummary(
  config: WorkerConfig,
  env: Readonly<Record<string, string | undefined>>,
): StartupSummary {
  const irish = config.trackedSymbols.filter(isIrishListed);
  const lines = [
    `Proveedor de datos: ${config.marketDataProvider}`,
    `Símbolos seguidos: ${config.trackedSymbols.length} (${irish.length} ETF irlandeses, que no entran ` +
      'en el sondeo frecuente)',
    `Sondeo de cotizaciones cada ${config.quotePollIntervalSeconds} s; velas de 1 minuto cada ` +
      `${config.intradaySyncIntervalSeconds} s`,
    `PostgreSQL: ${redactUrl(config.databaseUrl)}; Redis: ${redactUrl(config.redisUrl)}`,
  ];
  const warnings = [...config.warnings];

  if (config.marketDataProvider !== 'mock') {
    const estimate = estimateTwelveDataBudget({
      symbols: config.trackedSymbols,
      quotePollIntervalSeconds: config.quotePollIntervalSeconds,
      intradaySyncIntervalSeconds: config.intradaySyncIntervalSeconds,
      creditsPerMinute: positiveInt(env.TWELVE_DATA_CREDITS_PER_MINUTE, DEFAULT_CREDITS_PER_MINUTE),
      creditsPerDay: positiveInt(env.TWELVE_DATA_CREDITS_PER_DAY, DEFAULT_CREDITS_PER_DAY),
    });
    lines.push(
      `Gasto estimado de Twelve Data en un día de mercado: ${estimate.total} de ${estimate.limit} ` +
        `créditos (cotizaciones ${estimate.quotes}, intradía ${estimate.intraday}, diarias ` +
        `${estimate.daily}); la carga inicial gasta ${estimate.backfillOnce} más, una sola vez`,
    );
    warnings.push(...estimate.warnings);
  }
  return { lines, warnings };
}
