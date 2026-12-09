import type { SavedScreen, ScreenerResponse, ScreenerRow } from '@invertir/shared';

/** Una fila de prueba completa (una acción de EE.UU. con todos los datos); cada campo se puede cambiar. */
export function makeRow(symbol: string, overrides: Partial<ScreenerRow> = {}): ScreenerRow {
  return {
    symbol,
    name: `${symbol} Inc.`,
    type: 'stock',
    exchange: 'NASDAQ',
    currency: 'USD',
    price: 150.25,
    changePercent: 1.25,
    volume: 52_300_000,
    quotedAt: '2026-12-09T20:59:00.000Z',
    stale: false,
    dailyOnly: false,
    marketCap: 2_500_000_000_000,
    pe: 28.4,
    dividendYield: 0.55,
    industry: 'Technology',
    rsi: 55.2,
    sma50: 145,
    sma200: 130,
    aboveSma50: true,
    aboveSma200: true,
    high52w: 180,
    low52w: 110,
    distanceFromHigh: -16.53,
    perf1m: 3.2,
    perf3m: 8.4,
    perf1y: 21.7,
    sparkline: [140, 142, 141, 145, 148, 150.25],
    mine: false,
    ...overrides,
  };
}

/** Una fila sin ningún dato salvo el nombre (un valor recién añadido, sin velas ni perfil). */
export function makeEmptyRow(symbol: string, overrides: Partial<ScreenerRow> = {}): ScreenerRow {
  return makeRow(symbol, {
    price: null,
    changePercent: null,
    volume: null,
    quotedAt: null,
    marketCap: null,
    pe: null,
    dividendYield: null,
    industry: null,
    rsi: null,
    sma50: null,
    sma200: null,
    aboveSma50: null,
    aboveSma200: null,
    high52w: null,
    low52w: null,
    distanceFromHigh: null,
    perf1m: null,
    perf3m: null,
    perf1y: null,
    sparkline: [],
    ...overrides,
  });
}

/** Respuesta de prueba: el universo, lo que cumple y las opciones salen de las filas si no se dicen. */
export function makeScreenerResponse(
  rows: ScreenerRow[],
  overrides: Partial<ScreenerResponse> = {},
): ScreenerResponse {
  return {
    rows,
    truncated: false,
    universe: rows.length,
    matched: rows.length,
    missingData: 0,
    options: {
      exchanges: [...new Set(rows.map((row) => row.exchange))].sort(),
      industries: [
        ...new Set(rows.flatMap((row) => (row.industry === null ? [] : [row.industry]))),
      ].sort(),
    },
    pricesAsOf: '2026-12-09T20:59:00.000Z',
    ...overrides,
  };
}

/** Un filtro guardado de prueba. */
export function makeSaved(
  id: number,
  name: string,
  params = '',
  overrides: Partial<SavedScreen> = {},
): SavedScreen {
  return {
    id,
    name,
    params,
    createdAt: '2026-12-08T10:00:00.000Z',
    updatedAt: '2026-12-08T10:00:00.000Z',
    ...overrides,
  };
}
