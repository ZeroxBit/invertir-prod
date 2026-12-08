import { isValidSymbol, normalizeSymbol } from '@invertir/shared';

import {
  ALPHA_VANTAGE_DEFAULT_MIN_INTERVAL_MS,
  ALPHA_VANTAGE_DEFAULT_REQUESTS_PER_DAY,
  AlphaVantageProvider,
} from './alphavantage';
import { CreditLimiter, type Clock, type Sleep } from './credit-limiter';
import { MockMarketDataProvider } from './mock';
import type { MarketDataProvider, ProviderErrorHandler } from './provider';
import { RoutingMarketDataProvider } from './routing';
import { TwelveDataProvider } from './twelvedata';

/** Variables de entorno que lee la fábrica (por ejemplo, `process.env`). */
export type MarketDataEnv = Readonly<Record<string, string | undefined>>;

/** Dependencias sustituibles de la fábrica; pensadas para los tests. */
export interface MarketDataFactoryDeps {
  /** `fetch` para los adaptadores de Twelve Data y Alpha Vantage. */
  fetch?: typeof fetch;
  /** Reloj del mock, de los limitadores y de la caché de Alpha Vantage. */
  now?: Clock;
  /** Espera de los limitadores. */
  sleep?: Sleep;
  /** Destino de los avisos de configuración; por defecto, `console.warn`. */
  warn?: (message: string) => void;
  /**
   * Se llama cuando `getQuotes` devuelve cotizaciones incompletas por un fallo (con `twelvedata` y
   * `live`; el mock no falla). Recibe el error y en `context` el proveedor y los símbolos que
   * faltan por ese fallo:
   * - un lote de Twelve Data o un símbolo de Alpha Vantage que falla mientras los demás responden
   *   (`context.provider` es `twelvedata` o `alphavantage`);
   * - con `live`, un proveedor que falla del todo mientras el otro responde (por ejemplo, Alpha
   *   Vantage sin cupo diario mientras Twelve Data sigue funcionando).
   * Por defecto, un `console.warn` sin datos sensibles.
   */
  onProviderError?: ProviderErrorHandler;
}

/** Proveedores que se pueden elegir con `MARKET_DATA_PROVIDER`. */
export const MARKET_DATA_PROVIDER_NAMES = ['mock', 'twelvedata', 'live'] as const;

/** Créditos por minuto del plan gratuito de Twelve Data (valor por defecto). */
export const DEFAULT_CREDITS_PER_MINUTE = 8;
/** Créditos por día del plan gratuito de Twelve Data (valor por defecto). */
export const DEFAULT_CREDITS_PER_DAY = 800;

/**
 * Símbolos cuyas cotizaciones y velas se consultan por defecto. El plan gratuito de Twelve Data
 * da 800 créditos al día y cada símbolo de `/quote` o `/time_series` cuesta 1, así que la lista
 * se mantiene corta.
 */
export const DEFAULT_TRACKED_SYMBOLS: readonly string[] = Object.freeze([
  'AAPL',
  'MSFT',
  'NVDA',
  'AMZN',
  'GOOGL',
  'META',
  'TSLA',
  'SPY',
  'QQQ',
  'DIA',
  'IWM',
  'EUR/USD',
  'BTC/USD',
]);

/**
 * Interpreta una lista de símbolos separados por comas (por ejemplo, la variable
 * `TRACKED_SYMBOLS`): normaliza cada uno, valida su formato y quita los repetidos conservando el
 * orden. Si no hay ningún símbolo (valor ausente, vacío o solo comas y espacios) devuelve una
 * copia de {@link DEFAULT_TRACKED_SYMBOLS}.
 *
 * @throws {Error} Si algún símbolo tiene un formato inválido.
 */
export function parseTrackedSymbols(value?: string): string[] {
  const symbols: string[] = [];
  for (const raw of (value ?? '').split(',')) {
    const symbol = normalizeSymbol(raw);
    if (symbol === '') continue;
    if (!isValidSymbol(symbol)) {
      throw new Error(
        `Símbolo inválido en la lista de símbolos seguidos: "${raw.trim().slice(0, 40)}"`,
      );
    }
    if (!symbols.includes(symbol)) symbols.push(symbol);
  }
  return symbols.length > 0 ? symbols : [...DEFAULT_TRACKED_SYMBOLS];
}

/** Lee un entero positivo de una variable de entorno; usa `fallback` si falta o está vacía. */
function readPositiveInt(env: MarketDataEnv, name: string, fallback: number): number {
  const raw = env[name]?.trim();
  if (raw === undefined || raw === '') return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} debe ser un entero positivo`);
  }
  return parsed;
}

/** Crea el adaptador de Twelve Data con su limitador de créditos, según el entorno. */
function createTwelveData(
  env: MarketDataEnv,
  deps: MarketDataFactoryDeps,
  mode: string,
): TwelveDataProvider {
  const apiKey = env.TWELVE_DATA_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      `MARKET_DATA_PROVIDER=${mode} requiere definir TWELVE_DATA_API_KEY ` +
        '(usa MARKET_DATA_PROVIDER=mock para desarrollar sin clave)',
    );
  }
  const limiter = new CreditLimiter({
    perMinute: readPositiveInt(env, 'TWELVE_DATA_CREDITS_PER_MINUTE', DEFAULT_CREDITS_PER_MINUTE),
    perDay: readPositiveInt(env, 'TWELVE_DATA_CREDITS_PER_DAY', DEFAULT_CREDITS_PER_DAY),
    ...(deps.now ? { now: deps.now } : {}),
    ...(deps.sleep ? { sleep: deps.sleep } : {}),
  });
  return new TwelveDataProvider({
    apiKey,
    limiter,
    ...(deps.fetch ? { fetch: deps.fetch } : {}),
    ...(deps.onProviderError ? { onError: deps.onProviderError } : {}),
  });
}

/**
 * Crea el proveedor de datos de mercado según el entorno.
 *
 * - `MARKET_DATA_PROVIDER`: `mock` (por defecto), `twelvedata` o `live`.
 *   - `mock`: datos sintéticos, incluidos los ETF irlandeses. No necesita claves.
 *   - `twelvedata`: solo Twelve Data (acciones y ETF de EE.UU., divisas y cripto).
 *   - `live`: Twelve Data más Alpha Vantage para los ETF irlandeses de la lista curada. Si falta
 *     `ALPHA_VANTAGE_API_KEY` solo se avisa (con `console.warn`) y esos ETF no estarán disponibles.
 * - `TWELVE_DATA_API_KEY`: obligatoria con `twelvedata` y `live`.
 * - `TWELVE_DATA_CREDITS_PER_MINUTE` (8 por defecto) y `TWELVE_DATA_CREDITS_PER_DAY` (800 por
 *   defecto): límites del plan, para el {@link CreditLimiter}.
 * - `ALPHA_VANTAGE_API_KEY`, `ALPHA_VANTAGE_REQUESTS_PER_DAY` (25 por defecto) y
 *   `ALPHA_VANTAGE_MIN_INTERVAL_MS` (1100 por defecto).
 *
 * Los mensajes de error y de aviso nombran la variable con el problema, nunca su valor.
 *
 * @throws {Error} Si el proveedor no es válido, falta una clave obligatoria o un límite no es un
 * entero positivo.
 */
export function createMarketDataProvider(
  env: MarketDataEnv,
  deps: MarketDataFactoryDeps = {},
): MarketDataProvider {
  const choice = (env.MARKET_DATA_PROVIDER ?? '').trim().toLowerCase() || 'mock';

  if (choice === 'mock') {
    return new MockMarketDataProvider(deps.now ? { now: deps.now } : {});
  }

  if (choice === 'twelvedata') {
    return createTwelveData(env, deps, 'twelvedata');
  }

  if (choice === 'live') {
    const primary = createTwelveData(env, deps, 'live');
    const onError = deps.onProviderError ? { onError: deps.onProviderError } : {};
    const alphaVantageKey = env.ALPHA_VANTAGE_API_KEY?.trim();
    if (!alphaVantageKey) {
      (deps.warn ?? console.warn)(
        'ALPHA_VANTAGE_API_KEY no está definida: los ETF irlandeses (CSPX.L, VUAA.L, IWDA.L...) ' +
          'no estarán disponibles en MARKET_DATA_PROVIDER=live',
      );
      return new RoutingMarketDataProvider({ primary, ...onError });
    }
    const irish = new AlphaVantageProvider({
      apiKey: alphaVantageKey,
      requestsPerDay: readPositiveInt(
        env,
        'ALPHA_VANTAGE_REQUESTS_PER_DAY',
        ALPHA_VANTAGE_DEFAULT_REQUESTS_PER_DAY,
      ),
      minIntervalMs: readPositiveInt(
        env,
        'ALPHA_VANTAGE_MIN_INTERVAL_MS',
        ALPHA_VANTAGE_DEFAULT_MIN_INTERVAL_MS,
      ),
      ...(deps.fetch ? { fetch: deps.fetch } : {}),
      ...(deps.now ? { now: deps.now } : {}),
      ...(deps.sleep ? { sleep: deps.sleep } : {}),
      ...onError,
    });
    return new RoutingMarketDataProvider({ primary, irish, ...onError });
  }

  throw new Error(
    `MARKET_DATA_PROVIDER no es válido (valores permitidos: ${MARKET_DATA_PROVIDER_NAMES.join(', ')})`,
  );
}
