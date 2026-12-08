import { describe, expect, it } from 'vitest';

import { PREDECESSOR_CIKS, TickerMap, canonicalSymbol, padCik, predecessorCiks } from '../src';
import { fixture } from './helpers';

describe('padCik', () => {
  it('rellena con ceros hasta 10 dígitos', () => {
    expect(padCik(320193)).toBe('0000320193');
    expect(padCik('34088')).toBe('0000034088');
    expect(padCik('0000320193')).toBe('0000320193');
  });

  it('rechaza lo que no es un CIK', () => {
    expect(padCik('abc')).toBeUndefined();
    expect(padCik('')).toBeUndefined();
    expect(padCik('12345678901')).toBeUndefined();
    expect(padCik('../etc')).toBeUndefined();
  });
});

describe('canonicalSymbol', () => {
  it('usa el punto de las clases de acciones, como la plataforma', () => {
    expect(canonicalSymbol('BRK-B')).toBe('BRK.B');
    expect(canonicalSymbol(' brk.b ')).toBe('BRK.B');
    expect(canonicalSymbol('aapl')).toBe('AAPL');
  });
});

describe('TickerMap', () => {
  const map = new TickerMap(fixture('sec', 'company_tickers'));

  it('resuelve el ticker al CIK de 10 dígitos', () => {
    expect(map.cikFor('AAPL')).toBe('0000320193');
    expect(map.cikFor('msft')).toBe('0000789019');
    expect(map.cikFor('NVDA')).toBe('0001045810');
    expect(map.cikFor('XOM')).toBe('0002115436');
    expect(map.get('AAPL')?.title).toBe('Apple Inc.');
  });

  it('resuelve BRK.B (plataforma) y BRK-B (SEC) a la misma empresa', () => {
    expect(map.cikFor('BRK.B')).toBe('0001067983');
    expect(map.cikFor('BRK-B')).toBe('0001067983');
    expect(map.get('BRK.B')?.secTicker).toBe('BRK-B');
    expect(map.get('BRK-B')?.symbol).toBe('BRK.B');
  });

  it('varias clases de una empresa comparten el CIK', () => {
    expect(map.cikFor('GOOGL')).toBe(map.cikFor('GOOG'));
    expect(map.cikFor('BRK.A')).toBe(map.cikFor('BRK.B'));
  });

  it('devuelve undefined si la SEC no conoce el símbolo', () => {
    expect(map.get('NOEXISTE')).toBeUndefined();
    expect(map.cikFor('EUR/USD')).toBeUndefined();
  });

  it('ignora las filas mal formadas y acepta un arreglo', () => {
    const odd = new TickerMap([
      { cik_str: 1, ticker: 'AA', title: 'Uno' },
      { cik_str: 'x', ticker: 'BB' },
      { ticker: 'CC' },
      null,
      { cik_str: 2, ticker: 'AA', title: 'Repetido' },
    ]);
    expect(odd.size).toBe(1);
    expect(odd.get('AA')?.title).toBe('Uno');
    expect(new TickerMap('basura').size).toBe(0);
  });
});

describe('CIK predecesores', () => {
  it('XOM tiene como predecesor a Exxon Mobil Corporation', () => {
    expect(PREDECESSOR_CIKS.XOM).toEqual(['0000034088']);
    expect(predecessorCiks('XOM')).toEqual(['0000034088']);
    expect(predecessorCiks('xom')).toEqual(['0000034088']);
  });

  it('el resto de empresas no tienen', () => {
    expect(predecessorCiks('AAPL')).toEqual([]);
  });
});
