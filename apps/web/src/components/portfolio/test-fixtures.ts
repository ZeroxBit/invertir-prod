import type {
  ClosedPosition,
  InstrumentSummary,
  MoneyPair,
  PortfolioHistoryResponse,
  PortfolioPosition,
  PortfolioResponse,
  PortfolioTransaction,
} from '@invertir/shared';

export const AAPL: InstrumentSummary = {
  symbol: 'AAPL',
  name: 'Apple Inc.',
  exchange: 'NASDAQ',
  type: 'stock',
  currency: 'USD',
};

export const CSPX: InstrumentSummary = {
  symbol: 'CSPX.L',
  name: 'iShares Core S&P 500 UCITS ETF',
  exchange: 'LSE',
  type: 'etf',
  currency: 'GBX',
};

export const SAP: InstrumentSummary = {
  symbol: 'SAP',
  name: 'SAP SE',
  exchange: 'XETR',
  type: 'stock',
  currency: 'EUR',
};

export const BTC: InstrumentSummary = {
  symbol: 'BTC/USD',
  name: 'Bitcoin',
  exchange: 'Coinbase',
  type: 'crypto',
  currency: 'USD',
};

export const EURUSD: InstrumentSummary = {
  symbol: 'EUR/USD',
  name: 'Euro / US Dollar',
  exchange: 'FOREX',
  type: 'forex',
  currency: 'USD',
};

const pair = (base: number | null, local: number | null = base): MoneyPair => ({ local, base });

/** Posición abierta de ejemplo (AAPL: 10 acciones a USD 150, hoy a USD 180). */
export function makePosition(overrides: Partial<PortfolioPosition> = {}): PortfolioPosition {
  return {
    instrument: AAPL,
    quantity: '10',
    averageCost: 150,
    price: 180,
    priceAt: '2026-12-07T20:00:00.000Z',
    cost: pair(1500),
    value: pair(1800),
    unrealizedGain: pair(300),
    dayGain: pair(25),
    realizedGain: pair(0),
    dividends: pair(0),
    totalGain: pair(300),
    unrealizedGainPercent: 0.2,
    dayGainPercent: 0.0141,
    weight: 0.6,
    warnings: [],
    ...overrides,
  };
}

/** Posición sin cotización: todo lo que depende del precio es `null`. */
export function makeMissingPricePosition(instrument: InstrumentSummary = SAP): PortfolioPosition {
  return makePosition({
    instrument,
    quantity: '5',
    averageCost: 120,
    price: null,
    priceAt: null,
    value: pair(null),
    unrealizedGain: pair(null),
    dayGain: pair(null),
    totalGain: pair(null),
    unrealizedGainPercent: null,
    dayGainPercent: null,
    weight: null,
    warnings: [{ code: 'missing_price', symbol: instrument.symbol }],
  });
}

export function makeClosed(overrides: Partial<ClosedPosition> = {}): ClosedPosition {
  return {
    instrument: BTC,
    realizedGain: pair(-120.5),
    dividends: pair(0),
    totalGain: pair(-120.5),
    closedAt: '2026-11-20',
    ...overrides,
  };
}

/** Portafolio de ejemplo con dos posiciones (AAPL y CSPX.L) y la identidad de ganancias cuadrada. */
export function makePortfolio(overrides: Partial<PortfolioResponse> = {}): PortfolioResponse {
  const aapl = makePosition();
  const cspx = makePosition({
    instrument: CSPX,
    quantity: '3.5',
    averageCost: 61000,
    price: 62000,
    value: pair(840, 52_500),
    unrealizedGain: pair(40, 3_000),
    dayGain: pair(-5, -300),
    weight: 0.4,
    unrealizedGainPercent: 0.0488,
    dayGainPercent: -0.006,
  });
  return {
    currency: 'USD',
    totals: {
      value: 2640,
      cost: 2300,
      netContributed: 2300,
      unrealizedGain: 340,
      realizedGain: 0,
      dividends: 0,
      totalGain: 340,
      totalGainPercent: 0.1478,
      dayGain: 20,
      dayGainPercent: 0.0076,
    },
    positions: [aapl, cspx],
    closedPositions: [],
    allocation: {
      byInstrument: [
        { key: 'AAPL', label: 'AAPL', value: 1800, weight: 0.6818 },
        { key: 'CSPX.L', label: 'CSPX.L', value: 840, weight: 0.3182 },
      ],
      byType: [
        { key: 'stock', label: 'Acciones', value: 1800, weight: 0.6818 },
        { key: 'etf', label: 'ETF', value: 840, weight: 0.3182 },
      ],
      byIndustry: [
        { key: 'Technology', label: 'Tecnología', value: 1800, weight: 0.6818 },
        { key: 'none', label: 'Sin industria', value: 840, weight: 0.3182 },
      ],
      byCurrency: [
        { key: 'USD', label: 'USD', value: 1800, weight: 0.6818 },
        { key: 'GBX', label: 'GBX', value: 840, weight: 0.3182 },
      ],
    },
    fxRates: [{ pair: 'GBP/USD', rate: 1.2812, at: '2026-12-05T00:00:00.000Z', source: 'daily' }],
    warnings: [],
    marketDataKind: 'real',
    quoteIntervalSeconds: 10,
    maxOpenPositions: 30,
    ...overrides,
  };
}

export function makeEmptyPortfolio(overrides: Partial<PortfolioResponse> = {}): PortfolioResponse {
  return makePortfolio({
    totals: {
      value: 0,
      cost: 0,
      netContributed: 0,
      unrealizedGain: 0,
      realizedGain: 0,
      dividends: 0,
      totalGain: 0,
      totalGainPercent: null,
      dayGain: 0,
      dayGainPercent: null,
    },
    positions: [],
    closedPositions: [],
    allocation: { byInstrument: [], byType: [], byIndustry: [], byCurrency: [] },
    fxRates: [],
    ...overrides,
  });
}

export function makeHistory(
  overrides: Partial<PortfolioHistoryResponse> = {},
): PortfolioHistoryResponse {
  return {
    currency: 'USD',
    range: '1Y',
    points: [
      { date: '2026-12-03', value: 2500, netContributed: 2300 },
      { date: '2026-12-04', value: 2550, netContributed: 2300 },
      { date: '2026-12-07', value: 2640, netContributed: 2300 },
    ],
    ...overrides,
  };
}

let nextId = 1;

/** Operación de ejemplo (compra de 10 AAPL a 150). `overrides` pisa cualquier campo. */
export function makeTransaction(
  overrides: Partial<PortfolioTransaction> = {},
): PortfolioTransaction {
  return {
    id: nextId++,
    instrument: AAPL,
    type: 'buy',
    date: '2026-11-03',
    quantity: '10',
    price: '150',
    amount: null,
    fee: '0',
    splitFrom: null,
    splitTo: null,
    fxRate: null,
    note: null,
    createdAt: '2026-11-03T15:00:00.000Z',
    updatedAt: '2026-11-03T15:00:00.000Z',
    ...overrides,
  };
}

/** Cuerpo de un 409 `insufficient_quantity`, como lo manda la API. */
export function insufficientQuantityBody(
  overrides: { message?: string; available?: string; requested?: string } = {},
) {
  return {
    statusCode: 409,
    error: 'Conflict',
    code: 'insufficient_quantity' as const,
    message: overrides.message ?? 'No puedes vender más de lo que tienes.',
    details: {
      symbol: 'AAPL',
      date: '2026-11-03',
      available: overrides.available ?? '10',
      requested: overrides.requested ?? '25',
    },
  };
}
