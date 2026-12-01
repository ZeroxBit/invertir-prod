import type { Candle, Instrument, Quote } from '@invertir/shared';
import { describe, expect, it } from 'vitest';

import {
  CANDLE_TABLES,
  candleUpsertSql,
  chunk,
  deactivateMissingSql,
  instrumentUpsertSql,
  quoteUpsertSql,
  toCandleRows,
  toInstrumentRows,
  toQuoteRows,
  trackedFlagsSql,
} from './sql';

const aapl: Instrument = {
  symbol: 'AAPL',
  name: 'Apple Inc.',
  exchange: 'NASDAQ',
  type: 'stock',
  currency: 'USD',
  country: 'United States',
  sector: 'Technology',
  micCode: 'XNGS',
};

const cspx: Instrument = {
  symbol: 'CSPX.L',
  name: 'iShares Core S&P 500 UCITS ETF USD (Acc)',
  exchange: 'LSE',
  type: 'etf',
  currency: 'USD',
  isin: 'IE00B5BMR087',
  micCode: 'XLON',
};

describe('chunk', () => {
  it('parte en lotes de como mucho 1000 filas por defecto', () => {
    const batches = chunk(Array.from({ length: 2500 }, (_, i) => i));

    expect(batches.map((b) => b.length)).toEqual([1000, 1000, 500]);
    expect(batches.flat()).toHaveLength(2500);
  });

  it('con una lista vacía no devuelve lotes', () => {
    expect(chunk([])).toEqual([]);
  });

  it('un lote exacto no genera un lote vacío', () => {
    expect(chunk([1, 2, 3, 4], 2)).toEqual([
      [1, 2],
      [3, 4],
    ]);
  });

  it('rechaza un tamaño inválido', () => {
    expect(() => chunk([1], 0)).toThrow(RangeError);
    expect(() => chunk([1], 1.5)).toThrow(RangeError);
  });
});

describe('toInstrumentRows', () => {
  it('mapea los campos, marca los seguidos y rellena provider_symbol de los irlandeses', () => {
    const rows = toInstrumentRows([aapl, cspx], new Set(['AAPL']));

    expect(rows).toEqual([
      {
        symbol: 'AAPL',
        name: 'Apple Inc.',
        exchange: 'NASDAQ',
        mic_code: 'XNGS',
        type: 'stock',
        currency: 'USD',
        country: 'United States',
        sector: 'Technology',
        industry: null,
        isin: null,
        provider_symbol: null,
        is_tracked: true,
      },
      expect.objectContaining({
        symbol: 'CSPX.L',
        isin: 'IE00B5BMR087',
        provider_symbol: 'CSPX.LON',
        is_tracked: false,
      }),
    ]);
  });

  it('quita los símbolos repetidos y se queda con el primero', () => {
    const rows = toInstrumentRows([aapl, { ...aapl, name: 'Otra Apple' }], new Set());

    expect(rows).toHaveLength(1);
    expect(rows[0]?.name).toBe('Apple Inc.');
  });

  it('usa el símbolo como nombre y UNKNOWN como bolsa si vienen vacíos', () => {
    const [row] = toInstrumentRows([{ ...aapl, name: '  ', exchange: '' }], new Set());

    expect(row?.name).toBe('AAPL');
    expect(row?.exchange).toBe('UNKNOWN');
  });
});

describe('instrumentUpsertSql', () => {
  it('es un INSERT ... ON CONFLICT (symbol) con un solo parámetro JSON', () => {
    const rows = toInstrumentRows([aapl, cspx], new Set(['AAPL']));
    const query = instrumentUpsertSql(rows);

    expect(query.sql).toContain('INSERT INTO instruments');
    expect(query.sql).toContain('ON CONFLICT (symbol) DO UPDATE');
    expect(query.sql).toContain('r.type::instrument_type');
    expect(query.sql).toContain('is_active = true');
    expect(query.sql).toContain('updated_at = now()');
    expect(query.sql).toContain('COALESCE(EXCLUDED.sector, instruments.sector)');
    expect(query.values).toHaveLength(1);
    expect(JSON.parse(query.values[0] as string)).toEqual(rows);
  });

  it('no interpola valores en el texto SQL', () => {
    const [row] = toInstrumentRows(
      [{ ...aapl, name: "O'Brien'; DROP TABLE instruments;--" }],
      new Set(),
    );
    const query = instrumentUpsertSql([row as NonNullable<typeof row>]);

    expect(query.sql).not.toContain('DROP TABLE');
    expect(query.values.join()).toContain('DROP TABLE');
  });
});

describe('deactivateMissingSql y trackedFlagsSql', () => {
  it('desactivan sin borrar y sin tocar updated_at', () => {
    const deactivate = deactivateMissingSql(['AAPL', 'MSFT']);

    expect(deactivate.sql).toContain('SET is_active = false');
    expect(deactivate.sql).not.toContain('DELETE');
    expect(deactivate.sql).not.toContain('updated_at');
    expect(deactivate.values).toEqual([JSON.stringify(['AAPL', 'MSFT'])]);
  });

  it('el UPDATE de seguidos no toca updated_at', () => {
    const flags = trackedFlagsSql(['AAPL']);

    expect(flags.sql).toContain('SET is_tracked');
    expect(flags.sql).not.toContain('updated_at');
    expect(flags.values).toEqual([JSON.stringify(['AAPL'])]);
  });
});

describe('toCandleRows', () => {
  const candle = (time: number, close = 10): Candle => ({
    time,
    open: 9,
    high: 11,
    low: 8,
    close,
    volume: 100,
  });

  it('conserva las velas válidas en el orden recibido', () => {
    const { rows, dropped } = toCandleRows([candle(60), candle(120)]);

    expect(rows.map((r) => r.time)).toEqual([60, 120]);
    expect(dropped).toBe(0);
  });

  it('quita las repetidas por time y gana la última', () => {
    const { rows } = toCandleRows([candle(60, 10), candle(60, 12)]);

    expect(rows).toHaveLength(1);
    expect(rows[0]?.close).toBe(12);
  });

  it('descarta las velas con valores no numéricos', () => {
    const { rows, dropped } = toCandleRows([
      candle(60),
      { ...candle(120), close: Number.NaN },
      { ...candle(180), high: Number.POSITIVE_INFINITY },
    ]);

    expect(rows.map((r) => r.time)).toEqual([60]);
    expect(dropped).toBe(2);
  });
});

describe('candleUpsertSql', () => {
  const rows = [{ time: 1795996800, open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 }];

  it.each([
    ['1m', 'candles_1m'],
    ['1d', 'candles_1d'],
  ] as const)('%s escribe en %s con ON CONFLICT (instrument_id, time)', (interval, table) => {
    const query = candleUpsertSql(interval, 7, rows);

    expect(CANDLE_TABLES[interval]).toBe(table);
    expect(query.sql).toContain(`INSERT INTO ${table} `);
    expect(query.sql).toContain('to_timestamp(r.time)');
    expect(query.sql).toContain('ON CONFLICT (instrument_id, time) DO UPDATE');
    for (const column of ['open', 'high', 'low', 'close', 'volume']) {
      expect(query.sql).toContain(`${column} = EXCLUDED.${column}`);
    }
    expect(query.values).toEqual([7, JSON.stringify(rows)]);
  });

  it('el time viaja en segundos Unix', () => {
    const query = candleUpsertSql('1d', 1, rows);

    expect(JSON.parse(query.values[1] as string)[0].time).toBe(1795996800);
  });
});

describe('toQuoteRows y quoteUpsertSql', () => {
  const quote: Quote = {
    symbol: 'AAPL',
    price: 356.1,
    change: 1.2,
    changePercent: 0.34,
    volume: 1000,
    previousClose: 354.9,
    dayHigh: 357,
    dayLow: 353,
    updatedAt: '2026-11-30T15:00:00.000Z',
  };
  const ids = new Map([['AAPL', 1]]);
  const now = new Date('2026-11-30T16:00:00.000Z');

  it('mapea la cotización a una fila con el id del instrumento', () => {
    expect(toQuoteRows([quote], ids, now)).toEqual([
      {
        instrument_id: 1,
        price: 356.1,
        change: 1.2,
        change_percent: 0.34,
        volume: 1000,
        previous_close: 354.9,
        day_high: 357,
        day_low: 353,
        quoted_at: '2026-11-30T15:00:00.000Z',
      },
    ]);
  });

  it('descarta símbolos sin instrumento y valores no numéricos', () => {
    expect(toQuoteRows([{ ...quote, symbol: 'ZZZ' }], ids, now)).toEqual([]);
    expect(toQuoteRows([{ ...quote, price: Number.NaN }], ids, now)).toEqual([]);
  });

  it('usa la hora actual si updatedAt no es una fecha', () => {
    const [row] = toQuoteRows([{ ...quote, updatedAt: 'ayer' }], ids, now);

    expect(row?.quoted_at).toBe(now.toISOString());
  });

  it('genera un ON CONFLICT (instrument_id) con un parámetro JSON', () => {
    const rows = toQuoteRows([quote], ids, now);
    const query = quoteUpsertSql(rows);

    expect(query.sql).toContain('INSERT INTO quotes_latest');
    expect(query.sql).toContain('ON CONFLICT (instrument_id) DO UPDATE');
    expect(query.values).toEqual([JSON.stringify(rows)]);
  });
});
