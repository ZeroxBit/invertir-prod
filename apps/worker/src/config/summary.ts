import { isIrishListed } from '@invertir/market-data';

import { counted } from '../common/plural';
import { redactUrl } from '../common/redact';
import { redisChannels } from '../redis/redis-options';
import { estimateTwelveDataBudget } from './budget';
import type { WorkerConfig } from './env.schema';
import { readCreditLimits } from './intervals';

/** Seguimiento vigente: símbolos, orígenes e intervalos (los de `TrackingState`). */
export interface TrackingSnapshot {
  symbols: readonly string[];
  favorites: readonly string[];
  positions: readonly string[];
  alerts: readonly string[];
  /** Pares de divisas que solo se cargan con vela diaria. */
  dailyOnly: readonly string[];
  /** Instrumentos con operaciones de los que solo se carga una vez el histórico diario. */
  historyOnly?: readonly string[];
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
    positions: [],
    alerts: [],
    dailyOnly: [],
    quoteIntervalSeconds: config.quotePollIntervalSeconds,
    intradayIntervalSeconds: config.intradaySyncIntervalSeconds,
  },
): StartupSummary {
  const irish = tracking.symbols.filter(isIrishListed);
  const lines = [
    `Proveedor de datos: ${config.marketDataProvider}`,
    `Símbolos seguidos: ${tracking.symbols.length} (${counted(tracking.favorites.length, 'favorito', 'favoritos')}, ` +
      `${counted(tracking.positions.length, 'posición abierta', 'posiciones abiertas')}, ` +
      `${tracking.alerts.length} con alerta activa y ` +
      `${counted(irish.length, 'ETF irlandés', 'ETF irlandeses')}, que no entran en el sondeo frecuente)`,
    `Sondeo de cotizaciones cada ${tracking.quoteIntervalSeconds} s; velas de 1 minuto cada ` +
      `${tracking.intradayIntervalSeconds} s`,
    `PostgreSQL: ${redactUrl(config.databaseUrl)}; Redis: ${redactUrl(config.redisUrl)}`,
    `Canales de Redis: ${Object.values(redisChannels(config.redisUrl)).join(', ')}`,
    // Solo si están definidas, nunca sus valores: el User-Agent lleva un correo personal.
    `Fundamentales: SEC ${config.secUserAgent ? 'configurada' : 'SIN configurar (falta SEC_USER_AGENT)'}; ` +
      `Finnhub ${config.finnhubApiKey ? 'configurado' : 'sin clave (se omite)'}`,
  ];
  if (tracking.dailyOnly.length > 0) {
    lines.push(
      `Pares de divisas solo con vela diaria (para convertir el portafolio): ${tracking.dailyOnly.join(', ')}`,
    );
  }
  if (tracking.historyOnly && tracking.historyOnly.length > 0) {
    lines.push(
      'Histórico diario de operaciones pasadas (una sola carga, sin seguimiento): ' +
        tracking.historyOnly.join(', '),
    );
  }
  const warnings = [...config.warnings];

  if (config.marketDataProvider !== 'mock') {
    const estimate = estimateTwelveDataBudget({
      symbols: tracking.symbols,
      dailyOnlySymbols: tracking.dailyOnly,
      quotePollIntervalSeconds: tracking.quoteIntervalSeconds,
      intradaySyncIntervalSeconds: tracking.intradayIntervalSeconds,
      ...readCreditLimits(env),
    });
    lines.push(
      `Gasto estimado de Twelve Data en un día de mercado: ${estimate.total} de ${estimate.limit} ` +
        `créditos (cotizaciones ${estimate.quotes}, intradía ${estimate.intraday}, diarias ` +
        `${estimate.daily}); la carga inicial gasta ${estimate.backfillOnce} más, una sola vez. ` +
        'Las diarias son una pasada al día: si el worker está apagado a las 22:15 UTC, al arrancar ' +
        'se hace esa pasada una vez en lugar de repetirla (si es la primera vez con datos reales, ' +
        'se suma una pasada a la carga inicial)',
    );
    warnings.push(...estimate.warnings);
  }
  return { lines, warnings };
}
