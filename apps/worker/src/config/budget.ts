import { isIrishListed } from '@invertir/market-data';

/** Sesión regular de EE.UU. en horas (9:30 a 16:00). */
const EQUITY_SESSION_HOURS = 6.5;

/** Entrada de {@link estimateTwelveDataBudget}. */
export interface BudgetInput {
  /** Símbolos seguidos. Los ETF irlandeses se ignoran: van por Alpha Vantage. */
  symbols: readonly string[];
  /**
   * Pares de divisas que solo se cargan con vela diaria (los del portafolio): sin sondeo de
   * cotizaciones ni intradía, 1 crédito al día en `daily-sync` y 1 en el `backfill` inicial. Los que
   * ya estén en `symbols` no se cuentan dos veces.
   */
  dailyOnlySymbols?: readonly string[];
  quotePollIntervalSeconds: number;
  intradaySyncIntervalSeconds: number;
  /** Créditos por minuto del plan (8 en el plan gratuito). */
  creditsPerMinute: number;
  /** Créditos por día del plan (800 en el plan gratuito). */
  creditsPerDay: number;
}

/** Estimación del consumo de créditos de Twelve Data en un día de mercado entre semana. */
export interface BudgetEstimate {
  /** Créditos de `quotes-poll` (incluye la pasada final tras el cierre). */
  quotes: number;
  /** Créditos de `intraday-sync` (incluye la pasada final tras el cierre). */
  intraday: number;
  /** Créditos de `daily-sync` (22:15 UTC). */
  daily: number;
  /** Total diario (sin el `backfill`, que solo ocurre una vez por símbolo). */
  total: number;
  /** Créditos del `backfill` inicial (`1d` y `1m` de cada símbolo, una sola vez). */
  backfillOnce: number;
  /** Límite diario del plan. */
  limit: number;
  /** Segundos que tarda un sondeo de cotizaciones por el límite por minuto. */
  pollDurationSeconds: number;
  /** Avisos si la configuración no cabe en el plan. */
  warnings: string[];
}

/**
 * Estima los créditos diarios de Twelve Data de una configuración. Es una aproximación para avisar
 * al arrancar, no un contador: los símbolos con `/` (divisas y cripto) se tratan como de 24 horas
 * y el resto, como acciones y ETF de EE.UU. con sesión de 6,5 horas.
 *
 * Cada símbolo de `/quote` o `/time_series` cuesta 1 crédito por consulta. Los pares de divisas
 * solo diarios (`dailyOnlySymbols`) gastan 1 crédito al día: seguirlos las 24 horas costaría unos 121.
 */
export function estimateTwelveDataBudget(input: BudgetInput): BudgetEstimate {
  const symbols = input.symbols.filter((symbol) => !isIrishListed(symbol));
  const roundTheClock = symbols.filter((symbol) => symbol.includes('/')).length;
  const equities = symbols.length - roundTheClock;

  const pollsPerHour = 3600 / input.quotePollIntervalSeconds;
  const syncsPerHour = 3600 / input.intradaySyncIntervalSeconds;
  const quotes = Math.ceil(
    // Una pasada final tras el cierre por cada símbolo de sesión (ver `needsFinalQuotePass`).
    equities * (Math.ceil(EQUITY_SESSION_HOURS * pollsPerHour) + 1) +
      roundTheClock * Math.ceil(24 * pollsPerHour),
  );
  const intraday = Math.ceil(
    // Una pasada final tras el cierre por cada símbolo de sesión.
    equities * (Math.ceil(EQUITY_SESSION_HOURS * syncsPerHour) + 1) +
      roundTheClock * Math.ceil(24 * syncsPerHour),
  );
  const dailyOnly = [...new Set(input.dailyOnlySymbols ?? [])].filter(
    (symbol) => !isIrishListed(symbol) && !symbols.includes(symbol),
  );
  const daily = symbols.length + dailyOnly.length;
  const total = quotes + intraday + daily;
  // Los solo diarios cargan solo la vela `1d` en el backfill.
  const backfillOnce = symbols.length * 2 + dailyOnly.length;
  const pollDurationSeconds = Math.ceil(symbols.length / input.creditsPerMinute) * 60;

  const warnings: string[] = [];
  if (total > input.creditsPerDay) {
    warnings.push(
      `Con esta configuración se gastarían unos ${total} créditos de Twelve Data al día y el plan ` +
        `permite ${input.creditsPerDay}: sube QUOTE_POLL_INTERVAL_SECONDS o INTRADAY_SYNC_INTERVAL_SECONDS ` +
        'o reduce TRACKED_SYMBOLS',
    );
  } else if (total + backfillOnce > input.creditsPerDay) {
    warnings.push(
      `El gasto estimado (${total} créditos al día) cabe en el plan (${input.creditsPerDay}), pero ` +
        `no el primer día con la carga inicial del histórico (+${backfillOnce})`,
    );
  }
  if (pollDurationSeconds > input.quotePollIntervalSeconds && symbols.length > 0) {
    warnings.push(
      `Con ${input.creditsPerMinute} créditos por minuto, un sondeo de ${symbols.length} símbolos tarda ` +
        `unos ${pollDurationSeconds} s y QUOTE_POLL_INTERVAL_SECONDS es ${input.quotePollIntervalSeconds}: ` +
        'los sondeos se encolarán unos tras otros',
    );
  }
  return {
    quotes,
    intraday,
    daily,
    total,
    backfillOnce,
    limit: input.creditsPerDay,
    pollDurationSeconds,
    warnings,
  };
}
