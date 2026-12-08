import type { InstrumentType } from '@invertir/shared';

import { IRISH_ETFS } from '../ireland';
import type { SessionKind } from './calendar';

/** Definición de un instrumento sintético del mock. */
export interface MockInstrumentSpec {
  symbol: string;
  name: string;
  exchange: string;
  type: Extract<InstrumentType, 'stock' | 'etf' | 'forex' | 'crypto'>;
  currency: string;
  /** Precio de referencia: el que tiene el instrumento en {@link MOCK_ANCHOR_ISO}, más o menos el ruido. */
  basePrice: number;
  /** Decimales de los precios (el mínimo movimiento es `10^-decimals`). */
  decimals: number;
  /** Multiplicador de volatilidad (1 = una acción grande típica). */
  volatility: number;
  /** Volumen diario medio de una sesión completa (0 = el instrumento no tiene volumen). */
  avgDailyVolume: number;
  sector?: string;
  industry?: string;
  /** Código MIC de la bolsa (solo acciones y ETF). */
  micCode?: string;
  /** País del emisor; por defecto, EE.UU. en acciones y ETF. */
  country?: string;
  /** Código ISIN (solo los ETF irlandeses). */
  isin?: string;
  /** Régimen de negociación; por defecto se deduce del tipo. */
  sessionKind?: SessionKind;
}

/** Instante en que los precios del mock están centrados en su precio base. */
export const MOCK_ANCHOR_ISO = '2026-11-30T00:00:00Z';

const US = 'United States';

/** Instrumentos de EE.UU., divisas y cripto del mock (con velas intradía). */
const US_AND_MARKET_SPECS: readonly MockInstrumentSpec[] = [
  {
    symbol: 'AAPL',
    name: 'Apple Inc.',
    exchange: 'NASDAQ',
    type: 'stock',
    currency: 'USD',
    basePrice: 356.12,
    decimals: 2,
    volatility: 1,
    avgDailyVolume: 48_000_000,
    sector: 'Technology',
    industry: 'Consumer Electronics',
  },
  {
    symbol: 'MSFT',
    name: 'Microsoft Corporation',
    exchange: 'NASDAQ',
    type: 'stock',
    currency: 'USD',
    basePrice: 488.2,
    decimals: 2,
    volatility: 0.9,
    avgDailyVolume: 24_000_000,
    sector: 'Technology',
    industry: 'Software - Infrastructure',
  },
  {
    symbol: 'NVDA',
    name: 'NVIDIA Corporation',
    exchange: 'NASDAQ',
    type: 'stock',
    currency: 'USD',
    basePrice: 186.5,
    decimals: 2,
    volatility: 1.6,
    avgDailyVolume: 190_000_000,
    sector: 'Technology',
    industry: 'Semiconductors',
  },
  {
    symbol: 'AMZN',
    name: 'Amazon.com, Inc.',
    exchange: 'NASDAQ',
    type: 'stock',
    currency: 'USD',
    basePrice: 232.4,
    decimals: 2,
    volatility: 1.1,
    avgDailyVolume: 42_000_000,
    sector: 'Consumer Cyclical',
    industry: 'Internet Retail',
  },
  {
    symbol: 'GOOGL',
    name: 'Alphabet Inc. Class A',
    exchange: 'NASDAQ',
    type: 'stock',
    currency: 'USD',
    basePrice: 285.3,
    decimals: 2,
    volatility: 1.1,
    avgDailyVolume: 32_000_000,
    sector: 'Communication Services',
    industry: 'Internet Content & Information',
  },
  {
    symbol: 'META',
    name: 'Meta Platforms, Inc. Class A',
    exchange: 'NASDAQ',
    type: 'stock',
    currency: 'USD',
    basePrice: 641.75,
    decimals: 2,
    volatility: 1.3,
    avgDailyVolume: 14_000_000,
    sector: 'Communication Services',
    industry: 'Internet Content & Information',
  },
  {
    symbol: 'TSLA',
    name: 'Tesla, Inc.',
    exchange: 'NASDAQ',
    type: 'stock',
    currency: 'USD',
    basePrice: 412.9,
    decimals: 2,
    volatility: 2.5,
    avgDailyVolume: 85_000_000,
    sector: 'Consumer Cyclical',
    industry: 'Auto Manufacturers',
  },
  {
    symbol: 'JPM',
    name: 'JPMorgan Chase & Co.',
    exchange: 'NYSE',
    type: 'stock',
    currency: 'USD',
    basePrice: 301.4,
    decimals: 2,
    volatility: 0.8,
    avgDailyVolume: 9_000_000,
    sector: 'Financial Services',
    industry: 'Banks - Diversified',
  },
  {
    symbol: 'V',
    name: 'Visa Inc. Class A',
    exchange: 'NYSE',
    type: 'stock',
    currency: 'USD',
    basePrice: 338.6,
    decimals: 2,
    volatility: 0.75,
    avgDailyVolume: 6_500_000,
    sector: 'Financial Services',
    industry: 'Credit Services',
  },
  {
    symbol: 'XOM',
    name: 'Exxon Mobil Corporation',
    exchange: 'NYSE',
    type: 'stock',
    currency: 'USD',
    basePrice: 114.8,
    decimals: 2,
    volatility: 0.85,
    avgDailyVolume: 15_000_000,
    sector: 'Energy',
    industry: 'Oil & Gas Integrated',
  },
  {
    symbol: 'KO',
    name: 'The Coca-Cola Company',
    exchange: 'NYSE',
    type: 'stock',
    currency: 'USD',
    basePrice: 70.9,
    decimals: 2,
    volatility: 0.65,
    avgDailyVolume: 14_000_000,
    sector: 'Consumer Defensive',
    industry: 'Beverages - Non-Alcoholic',
  },
  {
    symbol: 'DIS',
    name: 'The Walt Disney Company',
    exchange: 'NYSE',
    type: 'stock',
    currency: 'USD',
    basePrice: 104.3,
    decimals: 2,
    volatility: 1,
    avgDailyVolume: 9_500_000,
    sector: 'Communication Services',
    industry: 'Entertainment',
  },
  {
    symbol: 'NFLX',
    name: 'Netflix, Inc.',
    exchange: 'NASDAQ',
    type: 'stock',
    currency: 'USD',
    basePrice: 108.6,
    decimals: 2,
    volatility: 1.3,
    avgDailyVolume: 30_000_000,
    sector: 'Communication Services',
    industry: 'Entertainment',
  },
  {
    symbol: 'AMD',
    name: 'Advanced Micro Devices, Inc.',
    exchange: 'NASDAQ',
    type: 'stock',
    currency: 'USD',
    basePrice: 214.7,
    decimals: 2,
    volatility: 1.7,
    avgDailyVolume: 45_000_000,
    sector: 'Technology',
    industry: 'Semiconductors',
  },
  {
    symbol: 'SPY',
    name: 'State Street SPDR S&P 500 ETF Trust',
    exchange: 'NYSE',
    type: 'etf',
    currency: 'USD',
    basePrice: 733.7,
    decimals: 2,
    volatility: 0.6,
    avgDailyVolume: 70_000_000,
  },
  {
    symbol: 'QQQ',
    name: 'Invesco QQQ Trust, Series 1',
    exchange: 'NASDAQ',
    type: 'etf',
    currency: 'USD',
    basePrice: 640.2,
    decimals: 2,
    volatility: 0.75,
    avgDailyVolume: 45_000_000,
  },
  {
    symbol: 'DIA',
    name: 'SPDR Dow Jones Industrial Average ETF Trust',
    exchange: 'NYSE',
    type: 'etf',
    currency: 'USD',
    basePrice: 482.5,
    decimals: 2,
    volatility: 0.5,
    avgDailyVolume: 3_200_000,
  },
  {
    symbol: 'IWM',
    name: 'iShares Russell 2000 ETF',
    exchange: 'NYSE',
    type: 'etf',
    currency: 'USD',
    basePrice: 251.4,
    decimals: 2,
    volatility: 0.8,
    avgDailyVolume: 32_000_000,
  },
  {
    symbol: 'EUR/USD',
    name: 'Euro / US Dollar',
    exchange: 'FOREX',
    type: 'forex',
    currency: 'USD',
    basePrice: 1.0888,
    decimals: 5,
    volatility: 0.3,
    avgDailyVolume: 0,
  },
  {
    symbol: 'USD/MXN',
    name: 'US Dollar / Mexican Peso',
    exchange: 'FOREX',
    type: 'forex',
    currency: 'MXN',
    basePrice: 17.85,
    decimals: 4,
    volatility: 0.35,
    avgDailyVolume: 0,
  },
  {
    symbol: 'GBP/USD',
    name: 'British Pound / US Dollar',
    exchange: 'FOREX',
    type: 'forex',
    currency: 'USD',
    basePrice: 1.2745,
    decimals: 5,
    volatility: 0.35,
    avgDailyVolume: 0,
  },
  {
    symbol: 'BTC/USD',
    name: 'Bitcoin / US Dollar',
    exchange: 'CRYPTO',
    type: 'crypto',
    currency: 'USD',
    basePrice: 58016.82,
    decimals: 2,
    volatility: 2.4,
    avgDailyVolume: 0,
  },
  {
    symbol: 'ETH/USD',
    name: 'Ethereum / US Dollar',
    exchange: 'CRYPTO',
    type: 'crypto',
    currency: 'USD',
    basePrice: 2540.3,
    decimals: 2,
    volatility: 2.8,
    avgDailyVolume: 0,
  },
];

/**
 * Parámetros sintéticos de los ETF irlandeses (precio base, volatilidad y volumen). El nombre, la
 * bolsa, la divisa y el ISIN salen de la lista curada ({@link IRISH_ETFS}). Los precios se parecen
 * a los reales de finales de 2026; `EQQQ.L` cotiza en peniques (GBX), de ahí un precio de 50 000.
 */
const IRISH_MOCK_PARAMS: Readonly<
  Record<string, { basePrice: number; volatility: number; avgDailyVolume: number }>
> = {
  'CSPX.L': { basePrice: 786.42, volatility: 0.6, avgDailyVolume: 190_000 },
  'VUAA.L': { basePrice: 132.55, volatility: 0.6, avgDailyVolume: 310_000 },
  'VUSA.L': { basePrice: 103.4, volatility: 0.6, avgDailyVolume: 260_000 },
  'IWDA.L': { basePrice: 142.2, volatility: 0.5, avgDailyVolume: 520_000 },
  'EQQQ.L': { basePrice: 50_120.5, volatility: 0.75, avgDailyVolume: 25_000 },
  'CNDX.L': { basePrice: 1_285.4, volatility: 0.75, avgDailyVolume: 90_000 },
  'VWRA.L': { basePrice: 168.3, volatility: 0.5, avgDailyVolume: 420_000 },
  'SXR8.DE': { basePrice: 678.9, volatility: 0.6, avgDailyVolume: 140_000 },
};

/** ETF irlandeses del mock: solo velas diarias, semanales y mensuales (sin intradía). */
const IRISH_SPECS: readonly MockInstrumentSpec[] = IRISH_ETFS.map(({ instrument }) => {
  const params = IRISH_MOCK_PARAMS[instrument.symbol];
  if (!params) throw new Error(`Faltan los parámetros del mock para ${instrument.symbol}`);
  return {
    symbol: instrument.symbol,
    name: instrument.name,
    exchange: instrument.exchange,
    type: 'etf' as const,
    currency: instrument.currency,
    decimals: 2,
    ...params,
    ...(instrument.micCode !== undefined ? { micCode: instrument.micCode } : {}),
    ...(instrument.country !== undefined ? { country: instrument.country } : {}),
    ...(instrument.isin !== undefined ? { isin: instrument.isin } : {}),
    sessionKind: 'europe' as const,
  };
});

/**
 * Catálogo fijo del mock: acciones y ETF de EE.UU., tres pares de divisas, dos criptomonedas y los
 * ETF irlandeses de la lista curada.
 */
export const MOCK_CATALOG: readonly MockInstrumentSpec[] = [...US_AND_MARKET_SPECS, ...IRISH_SPECS];

/** Régimen de negociación de un instrumento del mock. */
export function sessionKindOf(spec: MockInstrumentSpec): SessionKind {
  if (spec.sessionKind) return spec.sessionKind;
  if (spec.type === 'forex') return 'forex';
  if (spec.type === 'crypto') return 'crypto';
  return 'equity';
}

/** País que declara el catálogo del mock (acciones y ETF; las divisas y la cripto no tienen). */
export function countryOf(spec: MockInstrumentSpec): string | undefined {
  if (spec.country !== undefined) return spec.country;
  return spec.type === 'stock' || spec.type === 'etf' ? US : undefined;
}

/**
 * Código MIC de la bolsa del instrumento: el que declara, o el que corresponde en EE.UU.
 * (Nasdaq Global Select `XNGS`, NYSE `XNYS` y NYSE Arca `ARCX` para los ETF de NYSE).
 */
export function micCodeOf(spec: MockInstrumentSpec): string | undefined {
  if (spec.micCode !== undefined) return spec.micCode;
  if (spec.type !== 'stock' && spec.type !== 'etf') return undefined;
  if (spec.exchange === 'NASDAQ') return 'XNGS';
  return spec.type === 'etf' ? 'ARCX' : 'XNYS';
}
