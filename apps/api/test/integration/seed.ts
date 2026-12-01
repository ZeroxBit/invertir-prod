import type { Candle, InstrumentType } from '@invertir/shared';
import type { PrismaClient } from '@prisma/client';

import { TEST_DATABASE_NAME } from './test-db';

/**
 * Datos deterministas de los tests de integración. Las velas se generan con fórmulas (sin
 * aleatoriedad) y se exportan, para que los tests calculen los valores esperados por su cuenta
 * y los comparen con lo que devuelve la API.
 */

const MINUTE = 60;
const DAY = 24 * 60 * 60;

/** Redondea a `digits` decimales: así cada número es exactamente el mismo `double` tras pasar por la BD. */
const round = (value: number, digits: number): number => Number(value.toFixed(digits));

const utc = (year: number, month: number, day: number, hour = 0, minute = 0): number =>
  Date.UTC(year, month - 1, day, hour, minute) / 1000;

/** Una sesión regular de EE.UU. tiene 390 velas de 1 minuto (09:30 a 16:00 de Nueva York). */
export const SESSION_MINUTES = 390;

/**
 * Dos sesiones de AAPL a ambos lados del cambio de hora de 2026 (domingo 8 de marzo):
 * - Viernes 6 de marzo, horario de invierno (EST, UTC-5): abre a las 14:30 UTC.
 * - Lunes 9 de marzo, horario de verano (EDT, UTC-4): abre a las 13:30 UTC.
 */
export const WINTER_OPEN = utc(2026, 3, 6, 14, 30);
export const SUMMER_OPEN = utc(2026, 3, 9, 13, 30);

/** Velas de 1 minuto de una acción: precios entre 99 y 106 y volumen entre 1000 y 1499. */
function stockMinuteCandles(startSec: number, count: number, seed: number): Candle[] {
  return Array.from({ length: count }, (_unused, k) => {
    const open = round(100 + ((seed + k * 7) % 50) / 10, 2);
    return {
      time: startSec + k * MINUTE,
      open,
      high: round(open + 1 + (k % 3) * 0.25, 2),
      low: round(open - 1 - (k % 4) * 0.25, 2),
      close: round(open + ((k % 5) - 2) * 0.1, 2),
      volume: 1000 + ((seed + k * 13) % 500),
    };
  });
}

/** Velas de 1 minuto de una divisa (sin volumen). */
function forexMinuteCandles(startSec: number, count: number): Candle[] {
  return Array.from({ length: count }, (_unused, k) => {
    const open = round(1.08 + ((k * 7) % 50) / 10_000, 4);
    return {
      time: startSec + k * MINUTE,
      open,
      high: round(open + 0.0005, 4),
      low: round(open - 0.0005, 4),
      close: round(open + ((k % 5) - 2) / 10_000, 4),
      volume: 0,
    };
  });
}

/** Fechas `YYYY-MM-DD` de lunes a viernes entre dos fechas (ambas incluidas), sin los festivos. */
function businessDays(from: string, to: string, holidays: readonly string[] = []): string[] {
  const days: string[] = [];
  for (let t = Date.parse(from); t <= Date.parse(to); t += DAY * 1000) {
    const date = new Date(t);
    const iso = date.toISOString().slice(0, 10);
    if (date.getUTCDay() !== 0 && date.getUTCDay() !== 6 && !holidays.includes(iso)) {
      days.push(iso);
    }
  }
  return days;
}

/** Velas diarias: `time` son las 00:00 UTC de la fecha de la sesión. */
function dailyCandles(dates: readonly string[], base: number): Candle[] {
  return dates.map((date, d) => {
    const open = base + ((d * 3) % 40);
    return {
      time: Date.parse(date) / 1000,
      open,
      high: open + 2 + (d % 3),
      low: open - 2 - (d % 2),
      close: open + ((d % 5) - 2),
      volume: 10_000_000 + d * 1000,
    };
  });
}

/** 780 velas de 1 minuto: la sesión de invierno y la de verano completas. */
export const AAPL_1M: Candle[] = [
  ...stockMinuteCandles(WINTER_OPEN, SESSION_MINUTES, 3),
  ...stockMinuteCandles(SUMMER_OPEN, SESSION_MINUTES, 11),
];

/** 420 velas de 1 minuto, de las 22:00 UTC del 9 de marzo a las 04:59 UTC del 10 (cruza la medianoche). */
export const EURUSD_OPEN = utc(2026, 3, 9, 22, 0);
export const EURUSD_1M: Candle[] = forexMinuteCandles(EURUSD_OPEN, 420);

/** Velas diarias de AAPL de enero a marzo de 2026 (sin 1 de enero, 19 de enero ni 16 de febrero). */
export const AAPL_1D: Candle[] = dailyCandles(
  businessDays('2026-01-01', '2026-03-31', ['2026-01-01', '2026-01-19', '2026-02-16']),
  150,
);

/** Velas diarias de CSPX.L (un ETF irlandés: no tiene velas de 1 minuto). */
export const CSPX_1D: Candle[] = dailyCandles(businessDays('2026-02-02', '2026-03-27'), 500);

/** Velas diarias de SXR8.DE. */
export const SXR8_1D: Candle[] = dailyCandles(businessDays('2026-03-02', '2026-03-13'), 120);

export const QUOTED_AT = new Date('2026-03-09T20:00:00.000Z');

interface SeedInstrument {
  symbol: string;
  name: string;
  exchange: string;
  micCode?: string;
  type: InstrumentType;
  currency: string;
  country?: string;
  sector?: string;
  industry?: string;
  isin?: string;
  /** El worker lo sigue (`is_tracked`): la búsqueda lo sube entre los resultados relevantes. */
  isTracked?: boolean;
  isActive?: boolean;
}

/** Instrumentos de prueba. Los nombres están elegidos para probar el orden de la búsqueda. */
export const INSTRUMENTS: readonly SeedInstrument[] = [
  {
    symbol: 'AAPL',
    name: 'Apple Inc.',
    exchange: 'NASDAQ',
    micCode: 'XNGS',
    type: 'stock',
    currency: 'USD',
    country: 'United States',
    sector: 'Technology',
    industry: 'Consumer Electronics',
    isin: 'US0378331005',
  },
  {
    symbol: 'AAP',
    name: 'Advance Auto Parts Inc',
    exchange: 'NYSE',
    micCode: 'XNYS',
    type: 'stock',
    currency: 'USD',
  },
  {
    symbol: 'APLE',
    name: 'Apple Hospitality REIT Inc',
    exchange: 'NYSE',
    micCode: 'XNYS',
    type: 'stock',
    currency: 'USD',
  },
  {
    symbol: 'ZAPL',
    name: 'APL',
    exchange: 'NASDAQ',
    micCode: 'XNGS',
    type: 'stock',
    currency: 'USD',
  },
  {
    symbol: 'PEGY',
    name: 'Pineapple Energy Inc',
    exchange: 'NASDAQ',
    micCode: 'XNGS',
    type: 'stock',
    currency: 'USD',
  },
  {
    symbol: 'MSFT',
    name: 'Microsoft Corporation',
    exchange: 'NASDAQ',
    micCode: 'XNGS',
    type: 'stock',
    currency: 'USD',
    // Seguido pero sin relación con casi ninguna búsqueda: nunca debe colarse en los resultados.
    isTracked: true,
  },
  {
    symbol: 'BRK.B',
    name: 'Berkshire Hathaway Inc. Class B',
    exchange: 'NYSE',
    micCode: 'XNYS',
    type: 'stock',
    currency: 'USD',
  },
  {
    symbol: 'EUR/USD',
    name: 'Euro / US Dollar',
    exchange: 'FOREX',
    type: 'forex',
    currency: 'USD',
  },
  {
    symbol: 'BTC/USD',
    name: 'Bitcoin / US Dollar',
    exchange: 'CRYPTO',
    type: 'crypto',
    currency: 'USD',
  },
  {
    symbol: 'CSPX.L',
    name: 'iShares Core S&P 500 UCITS ETF USD (Acc)',
    exchange: 'LSE',
    micCode: 'XLON',
    type: 'etf',
    currency: 'USD',
    country: 'Ireland',
    isin: 'IE00B5BMR087',
  },
  {
    symbol: 'SXR8.DE',
    name: 'iShares Core S&P 500 UCITS ETF USD (Acc)',
    exchange: 'XETRA',
    micCode: 'XETR',
    type: 'etf',
    currency: 'EUR',
    country: 'Ireland',
    isin: 'IE00B5BMR087',
  },
  // Para probar que la búsqueda sube los SEGUIDOS relevantes (como en el catálogo real, con miles de
  // instrumentos): los ETF "Vanguard" no seguidos tienen nombres más cortos y por eso más similitud
  // con "vanguard" que VUAA.L, el que sí se sigue.
  {
    symbol: 'VUAA.L',
    name: 'Vanguard S&P 500 UCITS ETF (USD) Accumulating',
    exchange: 'LSE',
    micCode: 'XLON',
    type: 'etf',
    currency: 'USD',
    country: 'Ireland',
    isin: 'IE00BFMXXD54',
    isTracked: true,
  },
  {
    symbol: 'VOO',
    name: 'Vanguard S&P 500 ETF',
    exchange: 'NYSE ARCA',
    micCode: 'ARCX',
    type: 'etf',
    currency: 'USD',
  },
  {
    symbol: 'VOOG',
    name: 'Vanguard S&P 500 Growth ETF',
    exchange: 'NYSE ARCA',
    micCode: 'ARCX',
    type: 'etf',
    currency: 'USD',
  },
  {
    symbol: 'VDE',
    name: 'Vanguard Energy ETF',
    exchange: 'NYSE ARCA',
    micCode: 'ARCX',
    type: 'etf',
    currency: 'USD',
  },
  {
    symbol: 'VPU',
    name: 'Vanguard Utilities ETF',
    exchange: 'NYSE ARCA',
    micCode: 'ARCX',
    type: 'etf',
    currency: 'USD',
  },
  {
    symbol: 'VB',
    name: 'Vanguard Small-Cap ETF',
    exchange: 'NYSE ARCA',
    micCode: 'ARCX',
    type: 'etf',
    currency: 'USD',
  },
  // Seguido, y su nombre contiene "voo": relevante para la búsqueda "voo", pero el símbolo exacto
  // (VOO) y el prefijo (VOOG) van antes que cualquier seguido.
  {
    symbol: 'VDGM',
    name: 'Voodoo Games Inc',
    exchange: 'NASDAQ',
    micCode: 'XNGS',
    type: 'stock',
    currency: 'USD',
    isTracked: true,
  },
  // Para la búsqueda "qzx": QZXA es un prefijo relevante (su nombre contiene "qzx") y no seguido;
  // el otro es un prefijo seguido pero SIN relevancia (símbolo largo y nombre sin relación), así
  // que no debe subir por estar seguido.
  {
    symbol: 'QZXA',
    name: 'Qzx Alpha Corp',
    exchange: 'NYSE',
    micCode: 'XNYS',
    type: 'stock',
    currency: 'USD',
  },
  {
    symbol: 'QZXLONGSYMBOLXXXX',
    name: 'Zeta Holdings',
    exchange: 'NYSE',
    micCode: 'XNYS',
    type: 'stock',
    currency: 'USD',
    isTracked: true,
  },
  // Sin velas ni cotización.
  {
    symbol: 'NODATA',
    name: 'No Data Corp',
    exchange: 'NYSE',
    micCode: 'XNYS',
    type: 'stock',
    currency: 'USD',
  },
  // Dado de baja: la búsqueda no debe devolverlo.
  {
    symbol: 'OLDA',
    name: 'Apple Legacy Corp',
    exchange: 'NYSE',
    micCode: 'XNYS',
    type: 'stock',
    currency: 'USD',
    isActive: false,
  },
];

/** Cotizaciones de prueba (todas menos las de SXR8.DE, NODATA y los demás). */
export const QUOTES = {
  AAPL: {
    price: 190.5,
    change: 1.5,
    changePercent: 0.79,
    volume: 52_000_000,
    previousClose: 189,
    dayHigh: 191.2,
    dayLow: 188.7,
  },
  'EUR/USD': {
    price: 1.0842,
    change: -0.0013,
    changePercent: -0.12,
    volume: 0,
    previousClose: 1.0855,
    dayHigh: 1.0871,
    dayLow: 1.0829,
  },
  'CSPX.L': {
    price: 605.25,
    change: 2.75,
    changePercent: 0.46,
    volume: 120_000,
    previousClose: 602.5,
    dayHigh: 606,
    dayLow: 601.9,
  },
} as const;

/** Evita borrar por error una base de datos que no sea la de pruebas. */
export async function assertTestDatabase(prisma: PrismaClient): Promise<void> {
  const [row] = await prisma.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
  if (row?.name !== TEST_DATABASE_NAME) {
    throw new Error(
      `Los tests de integración solo pueden usar la base ${TEST_DATABASE_NAME}, pero la conexión apunta a "${row?.name ?? '?'}"`,
    );
  }
}

/** Vacía la base de pruebas y la rellena con los datos deterministas de este archivo. */
export async function seedDatabase(prisma: PrismaClient): Promise<void> {
  await assertTestDatabase(prisma);
  await prisma.$executeRaw`TRUNCATE TABLE quotes_latest, candles_1m, candles_1d, instruments RESTART IDENTITY CASCADE`;

  await prisma.instrument.createMany({
    data: INSTRUMENTS.map((instrument) => ({
      symbol: instrument.symbol,
      name: instrument.name,
      exchange: instrument.exchange,
      micCode: instrument.micCode ?? null,
      type: instrument.type,
      currency: instrument.currency,
      country: instrument.country ?? null,
      sector: instrument.sector ?? null,
      industry: instrument.industry ?? null,
      isin: instrument.isin ?? null,
      isTracked: instrument.isTracked ?? false,
      isActive: instrument.isActive ?? true,
    })),
  });

  const rows = await prisma.instrument.findMany({ select: { id: true, symbol: true } });
  const idOf = (symbol: string): number => {
    const id = rows.find((row) => row.symbol === symbol)?.id;
    if (id === undefined) {
      throw new Error(`Falta el instrumento ${symbol} en los datos de prueba`);
    }
    return id;
  };
  const toRows = (instrumentId: number, candles: readonly Candle[]) =>
    candles.map((candle) => ({
      instrumentId,
      time: new Date(candle.time * 1000),
      open: candle.open,
      high: candle.high,
      low: candle.low,
      close: candle.close,
      volume: candle.volume,
    }));

  await prisma.candle1m.createMany({
    data: [...toRows(idOf('AAPL'), AAPL_1M), ...toRows(idOf('EUR/USD'), EURUSD_1M)],
  });
  await prisma.candle1d.createMany({
    data: [
      ...toRows(idOf('AAPL'), AAPL_1D),
      ...toRows(idOf('CSPX.L'), CSPX_1D),
      ...toRows(idOf('SXR8.DE'), SXR8_1D),
    ],
  });
  await prisma.quoteLatest.createMany({
    data: Object.entries(QUOTES).map(([symbol, quote]) => ({
      instrumentId: idOf(symbol),
      ...quote,
      quotedAt: QUOTED_AT,
    })),
  });
}
