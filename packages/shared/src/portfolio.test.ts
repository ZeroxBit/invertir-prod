import { describe, expect, it } from 'vitest';

import { INSTRUMENT_TYPES } from './market';
import {
  FX_PAIRS,
  HOLDABLE_TYPES,
  INSUFFICIENT_QUANTITY_ERROR_CODE,
  MAX_OPEN_POSITIONS,
  MAX_TRANSACTION_NOTE,
  PORTFOLIO_CURRENCIES,
  PORTFOLIO_RANGES,
  PORTFOLIO_WARNING_CODES,
  SUPPORTED_HOLDING_CURRENCIES,
  TRANSACTIONS_DEFAULT_LIMIT,
  TRANSACTIONS_MAX_LIMIT,
  TRANSACTION_TYPES,
  fxPairsFor,
  isHoldable,
  isInsufficientQuantityError,
  majorCurrency,
  type InsufficientQuantityErrorBody,
  type MoneyPair,
  type PortfolioHistoryResponse,
  type PortfolioResponse,
  type TransactionInput,
} from './portfolio';

describe('constantes del portafolio', () => {
  it('define los tipos de operación, las divisas base y los rangos', () => {
    expect(TRANSACTION_TYPES).toEqual(['buy', 'sell', 'dividend', 'split']);
    expect(PORTFOLIO_CURRENCIES).toEqual(['USD', 'MXN']);
    expect(PORTFOLIO_RANGES).toEqual(['1M', '3M', '6M', 'YTD', '1Y', '5Y', 'MAX']);
  });

  it('los límites son los del plan', () => {
    expect(MAX_OPEN_POSITIONS).toBe(30);
    expect(MAX_TRANSACTION_NOTE).toBe(500);
    expect(TRANSACTIONS_DEFAULT_LIMIT).toBeLessThanOrEqual(TRANSACTIONS_MAX_LIMIT);
  });

  it('define las divisas admitidas en las posiciones', () => {
    expect(SUPPORTED_HOLDING_CURRENCIES).toEqual(['USD', 'EUR', 'GBP', 'GBX']);
  });

  it('define los pares de divisas y los códigos de aviso', () => {
    expect(FX_PAIRS).toEqual(['EUR/USD', 'GBP/USD', 'USD/MXN']);
    expect(PORTFOLIO_WARNING_CODES).toEqual([
      'missing_price',
      'missing_fx_rate',
      'missing_history',
    ]);
  });

  it('el código del error de cantidad insuficiente es "insufficient_quantity"', () => {
    expect(INSUFFICIENT_QUANTITY_ERROR_CODE).toBe('insufficient_quantity');
  });
});

describe('isHoldable', () => {
  it('solo se registran acciones, ETF y cripto', () => {
    expect(HOLDABLE_TYPES).toEqual(['stock', 'etf', 'crypto']);
    const accepted = INSTRUMENT_TYPES.filter((type) => isHoldable(type));
    expect(accepted).toEqual(['stock', 'etf', 'crypto']);
  });

  it.each(['index', 'forex', 'commodity', 'bond'] as const)('rechaza %s', (type) => {
    expect(isHoldable(type)).toBe(false);
  });
});

describe('majorCurrency', () => {
  it('GBX son peniques: 1 GBP = 100 GBX', () => {
    expect(majorCurrency('GBX')).toEqual({ currency: 'GBP', divisor: 100 });
  });

  it.each(['USD', 'EUR', 'GBP', 'MXN', 'JPY'])('%s es su propia divisa principal', (currency) => {
    expect(majorCurrency(currency)).toEqual({ currency, divisor: 1 });
  });

  it('normaliza mayúsculas y espacios', () => {
    expect(majorCurrency(' gbx ')).toEqual({ currency: 'GBP', divisor: 100 });
    expect(majorCurrency('usd')).toEqual({ currency: 'USD', divisor: 1 });
  });

  it('todas las divisas admitidas dan una divisa principal admitida', () => {
    for (const currency of SUPPORTED_HOLDING_CURRENCIES) {
      expect(['USD', 'EUR', 'GBP']).toContain(majorCurrency(currency).currency);
    }
  });
});

describe('fxPairsFor', () => {
  it('sin divisas no hace falta ningún par', () => {
    expect(fxPairsFor([])).toEqual([]);
  });

  it('con cualquier operación hace falta USD/MXN', () => {
    expect(fxPairsFor(['USD'])).toEqual(['USD/MXN']);
    expect(fxPairsFor(['USD', 'USD', 'USD'])).toEqual(['USD/MXN']);
  });

  it('EUR añade EUR/USD', () => {
    expect(fxPairsFor(['EUR'])).toEqual(['EUR/USD', 'USD/MXN']);
  });

  it('GBP y GBX añaden GBP/USD, una sola vez', () => {
    expect(fxPairsFor(['GBP'])).toEqual(['GBP/USD', 'USD/MXN']);
    expect(fxPairsFor(['GBX'])).toEqual(['GBP/USD', 'USD/MXN']);
    expect(fxPairsFor(['GBX', 'GBP', 'GBX'])).toEqual(['GBP/USD', 'USD/MXN']);
  });

  it('con todas las divisas piden los tres pares, en el orden de FX_PAIRS', () => {
    expect(fxPairsFor(['GBX', 'USD', 'EUR'])).toEqual(['EUR/USD', 'GBP/USD', 'USD/MXN']);
    expect(fxPairsFor(['GBX', 'USD', 'EUR'])).toEqual([...FX_PAIRS]);
  });

  it('ignora mayúsculas y espacios', () => {
    expect(fxPairsFor([' eur ', 'gbx'])).toEqual(['EUR/USD', 'GBP/USD', 'USD/MXN']);
  });

  it('las divisas no admitidas no añaden pares, pero la lista no vacía pide USD/MXN', () => {
    expect(fxPairsFor(['JPY'])).toEqual(['USD/MXN']);
  });

  it('no modifica la lista que recibe', () => {
    const input = ['EUR', 'USD'] as const;
    fxPairsFor(input);
    expect(input).toEqual(['EUR', 'USD']);
  });
});

describe('isInsufficientQuantityError', () => {
  const body: InsufficientQuantityErrorBody = {
    statusCode: 409,
    message: 'No tenías 10 acciones de AAPL el 2026-03-02',
    error: 'Conflict',
    code: 'insufficient_quantity',
    details: { symbol: 'AAPL', date: '2026-03-02', available: '4', requested: '10' },
  };

  it('reconoce el cuerpo del error', () => {
    expect(isInsufficientQuantityError(body)).toBe(true);
    expect(isInsufficientQuantityError(JSON.parse(JSON.stringify(body)))).toBe(true);
  });

  it.each([
    ['null', null],
    ['un texto', 'insufficient_quantity'],
    ['un error sin código', { statusCode: 409, message: 'x' }],
    ['otro código', { ...body, code: 'otro' }],
    ['sin detalles', { ...body, details: undefined }],
    ['detalles con números', { ...body, details: { ...body.details, available: 4 } }],
    ['detalles incompletos', { ...body, details: { symbol: 'AAPL' } }],
  ])('rechaza %s', (_name, value) => {
    expect(isInsufficientQuantityError(value)).toBe(false);
  });
});

describe('contratos del portafolio', () => {
  it('una operación es una unión discriminada por el tipo', () => {
    const inputs: TransactionInput[] = [
      { type: 'buy', symbol: 'AAPL', date: '2026-01-02', quantity: '10', price: '150.5' },
      { type: 'sell', symbol: 'AAPL', date: '2026-02-02', quantity: '5', price: '160', fee: '1' },
      { type: 'dividend', symbol: 'AAPL', date: '2026-03-02', amount: '2.5', fee: '0.4' },
      { type: 'split', symbol: 'AAPL', date: '2026-04-02', splitFrom: 1, splitTo: 4 },
    ];
    const described = inputs.map((input) => {
      switch (input.type) {
        case 'buy':
        case 'sell':
          return `${input.type} ${input.quantity}@${input.price}`;
        case 'dividend':
          return `dividend ${input.amount}`;
        case 'split':
          return `split ${input.splitFrom}:${input.splitTo}`;
      }
    });
    expect(described).toEqual(['buy 10@150.5', 'sell 5@160', 'dividend 2.5', 'split 1:4']);
    expect(inputs.map((input) => input.type)).toEqual([...TRANSACTION_TYPES]);
  });

  it('un importe puede no tener dato en la divisa base', () => {
    const pair: MoneyPair = { local: 100, base: null };
    expect(pair.base).toBeNull();
  });

  it('las respuestas viajan como JSON', () => {
    const history: PortfolioHistoryResponse = {
      currency: 'USD',
      range: 'YTD',
      points: [
        { date: '2026-01-02', value: 1500, netContributed: 1500 },
        { date: '2026-01-05', value: null, netContributed: null },
      ],
    };
    const empty: PortfolioResponse = {
      currency: 'MXN',
      totals: {
        value: null,
        cost: null,
        netContributed: null,
        unrealizedGain: null,
        realizedGain: null,
        dividends: null,
        totalGain: null,
        totalGainPercent: null,
        dayGain: null,
        dayGainPercent: null,
      },
      positions: [],
      closedPositions: [],
      allocation: { byInstrument: [], byType: [], byIndustry: [], byCurrency: [] },
      fxRates: [{ pair: 'USD/MXN', rate: 17.85, at: '2026-12-07T20:00:00Z', source: 'daily' }],
      warnings: [{ code: 'missing_fx_rate', symbol: 'EUR/USD', date: '2026-01-02' }],
      marketDataKind: 'mock',
      quoteIntervalSeconds: null,
      maxOpenPositions: MAX_OPEN_POSITIONS,
    };
    expect(JSON.parse(JSON.stringify(history))).toEqual(history);
    expect(JSON.parse(JSON.stringify(empty))).toEqual(empty);
  });
});
