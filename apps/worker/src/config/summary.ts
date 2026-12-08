import { isIrishListed } from '@invertir/market-data';

import { redactUrl } from '../common/redact';
import { estimateTwelveDataBudget } from './budget';
import type { WorkerConfig } from './env.schema';
import { readCreditLimits } from './intervals';

/** Seguimiento vigente: símbolos, favoritos e intervalos (los de `TrackingState`). */
export interface TrackingSnapshot {
  symbols: readonly string[];
  favorites: readonly string[];
  quoteIntervalSeconds: number;
  intradayIntervalSeconds: number;
}

/** Líneas informativas y avisos del arranque. Nunca incluye claves ni credenciales de URL. */
export interface StartupSummary {
  lines: string[];
  warnings: string[];
}

/**
 * Resumen de la configuración para el log de arranque (sin secretos) y, con un proveedor real, la
 * estimación del gasto diario de créditos de Twelve Data con sus avisos. `tracking` es el
 * seguimiento vigente (con los favoritos y los intervalos ya ajustados al presupuesto); sin él, el
 * de la configuración.
 */
export function buildStartupSummary(
  config: WorkerConfig,
  env: Readonly<Record<string, string | undefined>>,
  tracking: TrackingSnapshot = {
    symbols: config.trackedSymbols,
    favorites: [],
    quoteIntervalSeconds: config.quotePollIntervalSeconds,
    intradayIntervalSeconds: config.intradaySyncIntervalSeconds,
  },
): StartupSummary {
  const irish = tracking.symbols.filter(isIrishListed);
  const lines = [
    `Proveedor de datos: ${config.marketDataProvider}`,
    `Símbolos seguidos: ${tracking.symbols.length} (${tracking.favorites.length} favoritos y ` +
      `${irish.length} ETF irlandeses, que no entran en el sondeo frecuente)`,
    `Sondeo de cotizaciones cada ${tracking.quoteIntervalSeconds} s; velas de 1 minuto cada ` +
      `${tracking.intradayIntervalSeconds} s`,
    `PostgreSQL: ${redactUrl(config.databaseUrl)}; Redis: ${redactUrl(config.redisUrl)}`,
    // Solo si están definidas, nunca sus valores: el User-Agent lleva un correo personal.
    `Fundamentales: SEC ${config.secUserAgent ? 'configurada' : 'SIN configurar (falta SEC_USER_AGENT)'}; ` +
      `Finnhub ${config.finnhubApiKey ? 'configurado' : 'sin clave (se omite)'}`,
  ];
  const warnings = [...config.warnings];

  if (config.marketDataProvider !== 'mock') {
    const estimate = estimateTwelveDataBudget({
      symbols: tracking.symbols,
      quotePollIntervalSeconds: tracking.quoteIntervalSeconds,
      intradaySyncIntervalSeconds: tracking.intradayIntervalSeconds,
      ...readCreditLimits(env),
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
