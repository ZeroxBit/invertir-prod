import { TECHNICAL_TIMEFRAMES } from '@invertir/shared';
import { describe, expect, it } from 'vitest';
import { instrumentHref } from '@/lib/links';
import {
  TIMEFRAME_LABELS,
  describeIntervalNotice,
  isSessionTimeframe,
  isTechnicalTimeframe,
  resolveInterval,
  technicalHref,
} from './timeframes';

describe('TIMEFRAME_LABELS', () => {
  it('etiqueta las 8 temporalidades', () => {
    expect(TECHNICAL_TIMEFRAMES.map((interval) => TIMEFRAME_LABELS[interval])).toEqual([
      '5 min',
      '15 min',
      '30 min',
      '1 h',
      '4 h',
      'Diario',
      'Semanal',
      'Mensual',
    ]);
  });
});

describe('isTechnicalTimeframe', () => {
  it('acepta las 8 temporalidades y distingue 1m (un minuto) de 1M (un mes)', () => {
    for (const interval of TECHNICAL_TIMEFRAMES) expect(isTechnicalTimeframe(interval)).toBe(true);
    expect(isTechnicalTimeframe('1m')).toBe(false);
    expect(isTechnicalTimeframe('1M')).toBe(true);
    expect(isTechnicalTimeframe('1D')).toBe(false);
    expect(isTechnicalTimeframe(undefined)).toBe(false);
  });
});

describe('resolveInterval', () => {
  it('sin valor usa la temporalidad diaria sin aviso', () => {
    expect(resolveInterval(undefined, true)).toEqual({ interval: '1d', notice: null });
    expect(resolveInterval(undefined, false)).toEqual({ interval: '1d', notice: null });
  });

  it.each(TECHNICAL_TIMEFRAMES)('acepta %s en un instrumento con datos intradía', (interval) => {
    expect(resolveInterval(interval, true)).toEqual({ interval, notice: null });
  });

  it.each(['2h', '1m', '1D', '1H', 'diario', '', ' 1d', '1d '])(
    'rechaza %j: usa la diaria y avisa',
    (raw) => {
      expect(resolveInterval(raw, true)).toEqual({
        interval: '1d',
        notice: { kind: 'invalid', requested: raw },
      });
    },
  );

  it('rechaza un parámetro repetido (?interval=1h&interval=4h)', () => {
    expect(resolveInterval(['1h', '4h'], true)).toEqual({
      interval: '1d',
      notice: { kind: 'invalid', requested: '1h, 4h' },
    });
  });

  it.each(['5m', '15m', '30m', '1h', '4h'] as const)(
    'un ETF sin datos intradía (CSPX.L) que pide %s usa la diaria y lo avisa',
    (requested) => {
      expect(resolveInterval(requested, false)).toEqual({
        interval: '1d',
        notice: { kind: 'daily-only', requested },
      });
    },
  );

  it.each(['1d', '1w', '1M'] as const)('un ETF sin datos intradía admite %s', (interval) => {
    expect(resolveInterval(interval, false)).toEqual({ interval, notice: null });
  });
});

describe('describeIntervalNotice', () => {
  it('explica el aviso en español', () => {
    expect(describeIntervalNotice({ kind: 'daily-only', requested: '1h' })).toBe(
      'Este instrumento solo tiene velas diarias: no hay análisis de 1 h. Se muestra el diario.',
    );
    expect(describeIntervalNotice({ kind: 'invalid', requested: '2h' })).toBe(
      'La temporalidad «2h» no es válida. Se muestra el análisis diario.',
    );
  });
});

describe('technicalHref', () => {
  it('la diaria va sin parámetros y el resto con ?interval=', () => {
    expect(technicalHref('AAPL')).toBe('/instrumento/AAPL/tecnico');
    expect(technicalHref('AAPL', '1d')).toBe('/instrumento/AAPL/tecnico');
    expect(technicalHref('AAPL', '4h')).toBe('/instrumento/AAPL/tecnico?interval=4h');
    expect(technicalHref('AAPL', '1M')).toBe('/instrumento/AAPL/tecnico?interval=1M');
  });

  it('usa el slug de los pares', () => {
    expect(technicalHref('EUR/USD', '1w')).toBe('/instrumento/EUR_USD/tecnico?interval=1w');
  });

  it('parte de la misma ruta que la pestaña de la ficha (instrumentHref)', () => {
    for (const symbol of ['AAPL', 'EUR/USD', 'CSPX.L']) {
      expect(technicalHref(symbol)).toBe(instrumentHref(symbol, 'tecnico'));
      expect(technicalHref(symbol, '1h').startsWith(`${instrumentHref(symbol, 'tecnico')}?`)).toBe(
        true,
      );
    }
  });
});

describe('isSessionTimeframe', () => {
  it('las diarias o mayores son de sesión; las intradía no', () => {
    expect(['1d', '1w', '1M'].every(isSessionTimeframe)).toBe(true);
    expect(['5m', '15m', '30m', '1h', '4h'].some(isSessionTimeframe)).toBe(false);
  });
});
