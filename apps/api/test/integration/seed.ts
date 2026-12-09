import type { Candle, InstrumentType } from '@invertir/shared';
import type { PrismaClient } from '@prisma/client';

import { seedFundamentals } from './fundamentals-seed';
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

/** Velas diarias: `time` son las 00:00 UTC de la fecha de la sesión. `volume: false` = sin volumen. */
function dailyCandles(
  dates: readonly string[],
  base: number,
  { volume = true }: { volume?: boolean } = {},
): Candle[] {
  return dates.map((date, d) => {
    const open = base + ((d * 3) % 40);
    return {
      time: Date.parse(date) / 1000,
      open,
      high: open + 2 + (d % 3),
      low: open - 2 - (d % 2),
      close: open + ((d % 5) - 2),
      volume: volume ? 10_000_000 + d * 1000 : 0,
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

/** Velas diarias de EXUS.DE (un ETF irlandés no seguido: sin cotización). */
export const EXUS_1D: Candle[] = dailyCandles(businessDays('2026-03-02', '2026-03-13'), 120);

/**
 * "Ahora" de los tests de integración (el reloj de la API se sustituye por uno fijo): las
 * estadísticas usan las velas diarias de los 365 días anteriores y la portada se fecha con él.
 */
export const NOW = new Date('2026-04-01T12:00:00.000Z');

/** SPY: 45 velas diarias (más de las 30 de la minigráfica). */
export const SPY_1D: Candle[] = dailyCandles(businessDays('2026-01-26', '2026-03-27'), 600);

/** Una vela de SPY de hace más de 365 días: fuera de las estadísticas, con máximos y mínimos extremos. */
export const SPY_OLD_1D: Candle[] = [
  {
    time: Date.parse('2025-01-02') / 1000,
    open: 400,
    high: 999,
    low: 1,
    close: 410,
    volume: 999_999_999,
  },
];

/** QQQ: 10 velas diarias (menos de 30). */
export const QQQ_1D: Candle[] = dailyCandles(businessDays('2026-03-16', '2026-03-27'), 500);

/** NVDA: 5 velas diarias. */
export const NVDA_1D: Candle[] = dailyCandles(businessDays('2026-03-23', '2026-03-27'), 130);

/** BTC/USD: 35 velas diarias SIN volumen (la cripto no lo trae). */
export const BTC_1D: Candle[] = dailyCandles(businessDays('2026-02-09', '2026-03-27'), 80_000, {
  volume: false,
});

/**
 * Velas diarias PROVISIONALES (la sesión en curso, solo con velas de 1 minuto). Los tres
 * instrumentos son aparte (no seguidos) para no alterar el resto de las pruebas.
 *
 * - PRVA (acción): velas diarias hasta el lunes 13 de julio de 2026 y velas de 1 minuto de la sesión
 *   del martes 14 (horario de verano: 13:30 a 20:00 UTC) MÁS 10 velas de después del cierre (de las
 *   20:00 a las 20:10 ET, que son las 00:00 a las 00:10 UTC del 15): la fecha UTC de esas ya es la
 *   del día siguiente, pero su sesión es la del 14.
 * - PRVB (acción): igual que PRVA, pero con la vela diaria REAL del 14 ya escrita por el worker.
 * - PRVF (divisa): velas diarias hasta el 13 y velas de 1 minuto desde las 21:00 UTC del 14 hasta
 *   las 01:59 UTC del 15: dos fechas UTC, dos sesiones provisionales.
 */
export const PROVISIONAL_SESSION = utc(2026, 7, 14);
export const PRVA_OPEN = utc(2026, 7, 14, 13, 30);
export const PRVA_AFTER_HOURS = utc(2026, 7, 15, 0, 0);
export const PRVA_1D: Candle[] = dailyCandles(businessDays('2026-06-01', '2026-07-13'), 200);
export const PRVA_1M: Candle[] = [
  ...stockMinuteCandles(PRVA_OPEN, SESSION_MINUTES, 5),
  ...stockMinuteCandles(PRVA_AFTER_HOURS, 10, 9),
];
export const PRVB_1D: Candle[] = dailyCandles(businessDays('2026-06-01', '2026-07-14'), 200);
export const PRVF_OPEN = utc(2026, 7, 14, 21, 0);
export const PRVF_1D: Candle[] = dailyCandles(businessDays('2026-06-01', '2026-07-13'), 1, {
  volume: false,
});
export const PRVF_1M: Candle[] = forexMinuteCandles(PRVF_OPEN, 300);

/**
 * Análisis técnico (no seguidos, solo para esas pruebas):
 *
 * - TECH: 322 velas diarias (más de las 300 que usa el análisis) y 4 sesiones completas de velas de
 *   1 minuto (lunes 2 a jueves 5 de marzo de 2026, invierno), de las que salen 312 velas de 5 minutos,
 *   28 de 1 hora (la última, de 30 minutos, a las 20:30 UTC) y 8 de 4 horas. Las sesiones de 1 minuto
 *   son anteriores a la última vela diaria: no hay vela provisional.
 * - FLAT: 123 velas diarias con todos los precios iguales (una serie plana).
 */
export const TECH_1D: Candle[] = dailyCandles(businessDays('2025-01-02', '2026-03-27'), 100);
export const TECH_SESSION_OPENS = [
  utc(2026, 3, 2, 14, 30),
  utc(2026, 3, 3, 14, 30),
  utc(2026, 3, 4, 14, 30),
  utc(2026, 3, 5, 14, 30),
];
export const TECH_1M: Candle[] = TECH_SESSION_OPENS.flatMap((open, session) =>
  stockMinuteCandles(open, SESSION_MINUTES, session + 1),
);
export const FLAT_PRICE = 100.1;
export const FLAT_1D: Candle[] = businessDays('2025-10-01', '2026-03-20').map((date) => ({
  time: Date.parse(date) / 1000,
  open: FLAT_PRICE,
  high: FLAT_PRICE,
  low: FLAT_PRICE,
  close: FLAT_PRICE,
  volume: 1000,
}));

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
    isTracked: true,
  },
  {
    symbol: 'BTC/USD',
    name: 'Bitcoin / US Dollar',
    exchange: 'CRYPTO',
    type: 'crypto',
    currency: 'USD',
    isTracked: true,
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
    isTracked: true,
  },
  {
    symbol: 'EXUS.DE',
    name: 'Xtrackers MSCI World ex USA UCITS ETF 1C',
    exchange: 'XETRA',
    micCode: 'XETR',
    type: 'etf',
    currency: 'EUR',
    country: 'Ireland',
    isin: 'IE0006WW1TQ4',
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
  // Portada de mercados: seguidos de cada tipo (y uno no seguido, DIA, que no debe salir).
  {
    symbol: 'SPY',
    name: 'SPDR S&P 500 ETF Trust',
    exchange: 'NYSE ARCA',
    micCode: 'ARCX',
    type: 'etf',
    currency: 'USD',
    isTracked: true,
  },
  {
    symbol: 'QQQ',
    name: 'Invesco QQQ Trust',
    exchange: 'NASDAQ',
    micCode: 'XNGS',
    type: 'etf',
    currency: 'USD',
    isTracked: true,
  },
  {
    symbol: 'DIA',
    name: 'SPDR Dow Jones Industrial Average ETF Trust',
    exchange: 'NYSE ARCA',
    micCode: 'ARCX',
    type: 'etf',
    currency: 'USD',
  },
  {
    symbol: 'NVDA',
    name: 'NVIDIA Corporation',
    exchange: 'NASDAQ',
    micCode: 'XNGS',
    type: 'stock',
    currency: 'USD',
    isTracked: true,
  },
  {
    symbol: 'TSLA',
    name: 'Tesla Inc',
    exchange: 'NASDAQ',
    micCode: 'XNGS',
    type: 'stock',
    currency: 'USD',
    isTracked: true,
  },
  {
    symbol: 'AMZN',
    name: 'Amazon.com Inc',
    exchange: 'NASDAQ',
    micCode: 'XNGS',
    type: 'stock',
    currency: 'USD',
    isTracked: true,
  },
  {
    symbol: 'XLK',
    name: 'Technology Select Sector SPDR Fund',
    exchange: 'NYSE ARCA',
    micCode: 'ARCX',
    type: 'etf',
    currency: 'USD',
    isTracked: true,
  },
  // Velas diarias provisionales (ver PRVA_1D): no seguidos, solo para esas pruebas.
  {
    symbol: 'PRVA',
    name: 'Sesion Abierta Alfa',
    exchange: 'NYSE',
    micCode: 'XNYS',
    type: 'stock',
    currency: 'USD',
  },
  {
    symbol: 'PRVB',
    name: 'Sesion Cerrada Beta',
    exchange: 'NYSE',
    micCode: 'XNYS',
    type: 'stock',
    currency: 'USD',
  },
  {
    symbol: 'PRVF',
    name: 'Sesion Divisa Foxtrot',
    exchange: 'FOREX',
    type: 'forex',
    currency: 'USD',
  },
  // Análisis técnico (ver TECH_1D): no seguidos, solo para esas pruebas.
  {
    symbol: 'TECH',
    name: 'Serie Tecnica Larga',
    exchange: 'NYSE',
    micCode: 'XNYS',
    type: 'stock',
    currency: 'USD',
  },
  {
    symbol: 'FLAT',
    name: 'Serie Tecnica Plana',
    exchange: 'NYSE',
    micCode: 'XNYS',
    type: 'stock',
    currency: 'USD',
  },
  // Fundamentales (ver fundamentals-seed.ts): JPM y WMT no tienen cotización en la semilla.
  {
    symbol: 'JPM',
    name: 'JPMorgan Chase & Co.',
    exchange: 'NYSE',
    micCode: 'XNYS',
    type: 'stock',
    currency: 'USD',
  },
  {
    symbol: 'WMT',
    name: 'Walmart Inc.',
    exchange: 'NASDAQ',
    micCode: 'XNGS',
    type: 'stock',
    currency: 'USD',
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
    isTracked: true,
  },
];

/**
 * Acciones de relleno para las pruebas de favoritos (FV01 a FV45): no seguidas, activas y sin velas ni
 * cotización. Hacen falta más de 30 para probar el máximo de favoritos con peticiones simultáneas.
 */
export const FAVORITE_CANDIDATES: readonly string[] = Array.from(
  { length: 45 },
  (_unused, i) => `FV${String(i + 1).padStart(2, '0')}`,
);

/** Cotizaciones de prueba (todas menos las de EXUS.DE, NODATA y los demás). */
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
  // Portada: variación positiva (SPY, MSFT, XLK), negativa (QQQ, NVDA) y cero (TSLA).
  SPY: {
    price: 620.1,
    change: 4.9,
    changePercent: 0.8,
    volume: 80_000_000,
    previousClose: 615.2,
    dayHigh: 621,
    dayLow: 614,
  },
  QQQ: {
    price: 540.3,
    change: -6.6,
    changePercent: -1.2,
    volume: 50_000_000,
    previousClose: 546.9,
    dayHigh: 547,
    dayLow: 539,
  },
  MSFT: {
    price: 430,
    change: 2.1,
    changePercent: 0.5,
    volume: 20_000_000,
    previousClose: 427.9,
    dayHigh: 431,
    dayLow: 427,
  },
  NVDA: {
    price: 130.2,
    change: -3.3,
    changePercent: -2.5,
    volume: 60_000_000,
    previousClose: 133.5,
    dayHigh: 134,
    dayLow: 129,
  },
  TSLA: {
    price: 250,
    change: 0,
    changePercent: 0,
    volume: 30_000_000,
    previousClose: 250,
    dayHigh: 252,
    dayLow: 248,
  },
  XLK: {
    price: 230,
    change: 0.46,
    changePercent: 0.2,
    volume: 5_000_000,
    previousClose: 229.54,
    dayHigh: 231,
    dayLow: 229,
  },
  // Cripto con la mayor subida y mucho volumen: no debe salir en los movimientos.
  'BTC/USD': {
    price: 90_000,
    change: 4285.7,
    changePercent: 5,
    volume: 900_000_000,
    previousClose: 85_714.3,
    dayHigh: 91_000,
    dayLow: 85_000,
  },
  // No seguido (DIA) y dado de baja (OLDA), ambos con cotización: no deben salir en la portada.
  DIA: {
    price: 450,
    change: 9,
    changePercent: 2,
    volume: 1_000_000_000,
    previousClose: 441,
    dayHigh: 451,
    dayLow: 440,
  },
  OLDA: {
    price: 10,
    change: 0.9,
    changePercent: 9,
    volume: 2_000_000_000,
    previousClose: 9.1,
    dayHigh: 10,
    dayLow: 9,
  },
} as const;

/**
 * Estadísticas esperadas de unas velas diarias, calculadas por su cuenta (sin SQL): velas de los
 * 365 días anteriores a {@link NOW}; media del volumen de las últimas 30 (nula si todas son 0).
 */
export function expectedStats(candles: readonly Candle[]): {
  fiftyTwoWeekHigh: number;
  fiftyTwoWeekLow: number;
  averageVolume30d: number | null;
  sessions: number;
} | null {
  const since = NOW.getTime() / 1000 - 365 * 24 * 60 * 60;
  const used = candles.filter((candle) => candle.time >= since).sort((a, b) => a.time - b.time);
  if (used.length === 0) return null;
  const lastVolumes = used.slice(-30).map((candle) => candle.volume);
  const total = lastVolumes.reduce((sum, volume) => sum + volume, 0);
  return {
    fiftyTwoWeekHigh: Math.max(...used.map((candle) => candle.high)),
    fiftyTwoWeekLow: Math.min(...used.map((candle) => candle.low)),
    averageVolume30d: total > 0 ? total / lastVolumes.length : null,
    sessions: used.length,
  };
}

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
  await prisma.$executeRaw`TRUNCATE TABLE app_settings, favorites, notifications, alerts, transactions, news_articles, news_feeds, earnings_calendar, earnings_calendar_sync, saved_screens, fundamentals_status, analyst_recommendations, earnings_reports, financial_statements, company_profiles, quotes_latest, candles_1m, candles_1d, instruments RESTART IDENTITY CASCADE`;

  await prisma.instrument.createMany({
    data: [
      ...INSTRUMENTS,
      ...FAVORITE_CANDIDATES.map((symbol): SeedInstrument => ({
        symbol,
        name: `Relleno ${symbol}`,
        exchange: 'NYSE',
        micCode: 'XNYS',
        type: 'stock',
        currency: 'USD',
      })),
    ].map((instrument) => ({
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
    data: [
      ...toRows(idOf('AAPL'), AAPL_1M),
      ...toRows(idOf('EUR/USD'), EURUSD_1M),
      ...toRows(idOf('PRVA'), PRVA_1M),
      ...toRows(idOf('PRVB'), PRVA_1M),
      ...toRows(idOf('PRVF'), PRVF_1M),
      ...toRows(idOf('TECH'), TECH_1M),
    ],
  });
  await prisma.candle1d.createMany({
    data: [
      ...toRows(idOf('AAPL'), AAPL_1D),
      ...toRows(idOf('CSPX.L'), CSPX_1D),
      ...toRows(idOf('EXUS.DE'), EXUS_1D),
      ...toRows(idOf('SPY'), [...SPY_OLD_1D, ...SPY_1D]),
      ...toRows(idOf('QQQ'), QQQ_1D),
      ...toRows(idOf('NVDA'), NVDA_1D),
      ...toRows(idOf('BTC/USD'), BTC_1D),
      ...toRows(idOf('PRVA'), PRVA_1D),
      ...toRows(idOf('PRVB'), PRVB_1D),
      ...toRows(idOf('PRVF'), PRVF_1D),
      ...toRows(idOf('TECH'), TECH_1D),
      ...toRows(idOf('FLAT'), FLAT_1D),
    ],
  });
  await prisma.quoteLatest.createMany({
    data: Object.entries(QUOTES).map(([symbol, quote]) => ({
      instrumentId: idOf(symbol),
      ...quote,
      quotedAt: QUOTED_AT,
    })),
  });

  await seedFundamentals(prisma, idOf, NOW);
}
