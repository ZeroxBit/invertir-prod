import { NEWS_SIMILAR_ETFS, isValidSymbol } from '@invertir/shared';
import { describe, expect, it } from 'vitest';

import { IRISH_ETFS, getIrishEtf, isIrishListed, supportsIntraday } from '../src';

/** Comprueba el dígito de control de un ISIN (algoritmo de Luhn sobre las letras convertidas a números). */
function hasValidIsinChecksum(isin: string): boolean {
  const digits = [...isin].map((c) => (/\d/.test(c) ? c : String(c.charCodeAt(0) - 55))).join('');
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = Number(digits[i]);
    if (double) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    double = !double;
  }
  return sum % 10 === 0;
}

describe('IRISH_ETFS (lista curada)', () => {
  it('contiene los 8 ETF acordados con su bolsa, MIC, divisa, ISIN y símbolo de Alpha Vantage', () => {
    expect(
      IRISH_ETFS.map((e) => [
        e.instrument.symbol,
        e.instrument.name,
        e.instrument.exchange,
        e.instrument.micCode,
        e.instrument.currency,
        e.instrument.isin,
        e.providerSymbol,
      ]),
    ).toEqual([
      [
        'CSPX.L',
        'iShares Core S&P 500 UCITS ETF USD (Acc)',
        'LSE',
        'XLON',
        'USD',
        'IE00B5BMR087',
        'CSPX.LON',
      ],
      [
        'VUAA.L',
        'Vanguard S&P 500 UCITS ETF (USD) Accumulating',
        'LSE',
        'XLON',
        'USD',
        'IE00BFMXXD54',
        'VUAA.LON',
      ],
      [
        'VUSA.L',
        'Vanguard S&P 500 UCITS ETF (USD) Distributing',
        'LSE',
        'XLON',
        'GBP',
        'IE00B3XXRP09',
        'VUSA.LON',
      ],
      [
        'IWDA.L',
        'iShares Core MSCI World UCITS ETF USD (Acc)',
        'LSE',
        'XLON',
        'USD',
        'IE00B4L5Y983',
        'IWDA.LON',
      ],
      [
        'EQQQ.L',
        'Invesco EQQQ NASDAQ-100 UCITS ETF Dist',
        'LSE',
        'XLON',
        'GBX',
        'IE0032077012',
        'EQQQ.LON',
      ],
      [
        'CNDX.L',
        'iShares NASDAQ 100 UCITS ETF USD (Acc)',
        'LSE',
        'XLON',
        'USD',
        'IE00B53SZB19',
        'CNDX.LON',
      ],
      [
        'VWRA.L',
        'Vanguard FTSE All-World UCITS ETF (USD) Accumulating',
        'LSE',
        'XLON',
        'USD',
        'IE00BK5BQT80',
        'VWRA.LON',
      ],
      [
        'SXR8.DE',
        'iShares Core S&P 500 UCITS ETF USD (Acc)',
        'XETRA',
        'XETR',
        'EUR',
        'IE00B5BMR087',
        'SXR8.DEX',
      ],
    ]);
  });

  it('todos los ISIN empiezan por IE (valores domiciliados en Irlanda) y son válidos', () => {
    for (const { instrument } of IRISH_ETFS) {
      expect(instrument.isin).toMatch(/^IE[A-Z0-9]{9}[0-9]$/);
      expect(hasValidIsinChecksum(instrument.isin as string)).toBe(true);
    }
  });

  it('todos los símbolos pasan isValidSymbol y no hay repetidos', () => {
    const symbols = IRISH_ETFS.map((e) => e.instrument.symbol);
    expect(symbols.every(isValidSymbol)).toBe(true);
    expect(new Set(symbols).size).toBe(symbols.length);
    const providerSymbols = IRISH_ETFS.map((e) => e.providerSymbol);
    expect(new Set(providerSymbols).size).toBe(providerSymbols.length);
  });

  it('todos son ETF irlandeses con sufijo de bolsa canónico y símbolo de Alpha Vantage', () => {
    for (const { instrument, providerSymbol } of IRISH_ETFS) {
      expect(instrument.type).toBe('etf');
      expect(instrument.country).toBe('Ireland');
      expect(instrument.symbol).toMatch(/^[A-Z0-9]+\.(L|DE)$/);
      expect(providerSymbol).toMatch(/^[A-Z0-9]+\.(LON|DEX)$/);
      // El sufijo canónico y el del proveedor corresponden a la misma bolsa.
      expect(providerSymbol.startsWith(instrument.symbol.split('.')[0] as string)).toBe(true);
      expect(
        instrument.exchange === 'LSE'
          ? instrument.symbol.endsWith('.L')
          : instrument.symbol.endsWith('.DE'),
      ).toBe(true);
    }
  });

  it('todos tienen un ETF de EE.UU. equivalente para sus noticias, y la tabla no tiene de más', () => {
    // Finnhub no tiene noticias de Londres ni de Xetra: sin esta correspondencia, un ETF irlandés
    // nuevo en la lista curada se quedaría sin noticias en su ficha.
    const symbols = IRISH_ETFS.map((entry) => entry.instrument.symbol);
    for (const symbol of symbols) {
      expect(NEWS_SIMILAR_ETFS[symbol], symbol).toBeDefined();
    }
    expect(Object.keys(NEWS_SIMILAR_ETFS).sort()).toEqual([...symbols].sort());
  });

  it('EQQQ.L cotiza en peniques (GBX) y VUSA.L en libras (GBP)', () => {
    expect(getIrishEtf('EQQQ.L')?.instrument.currency).toBe('GBX');
    expect(getIrishEtf('VUSA.L')?.instrument.currency).toBe('GBP');
  });

  it('está congelada: no se puede modificar por accidente', () => {
    expect(Object.isFrozen(IRISH_ETFS)).toBe(true);
    expect(Object.isFrozen(IRISH_ETFS[0])).toBe(true);
    expect(Object.isFrozen(IRISH_ETFS[0]?.instrument)).toBe(true);
  });
});

describe('isIrishListed', () => {
  it.each(IRISH_ETFS.map((e) => e.instrument.symbol))('%s es irlandés', (symbol) => {
    expect(isIrishListed(symbol)).toBe(true);
    expect(isIrishListed(symbol.toLowerCase())).toBe(true);
    expect(isIrishListed(` ${symbol} `)).toBe(true);
  });

  it.each(['AAPL', 'SPY', 'QQQ', 'EUR/USD', 'BTC/USD', '', 'CSPX', 'IWDA.AS'])(
    '%j no es irlandés',
    (symbol) => {
      expect(isIrishListed(symbol)).toBe(false);
    },
  );

  it('las empresas irlandesas que cotizan en EE.UU. (ACN, MDT, LIN) se quedan en Twelve Data', () => {
    for (const symbol of ['ACN', 'MDT', 'LIN', 'JCI', 'STX']) {
      expect(isIrishListed(symbol)).toBe(false);
    }
  });

  it('los símbolos de Alpha Vantage no son canónicos', () => {
    for (const { providerSymbol } of IRISH_ETFS) expect(isIrishListed(providerSymbol)).toBe(false);
  });
});

describe('supportsIntraday', () => {
  it('es false para los irlandeses y true para el resto', () => {
    for (const { instrument } of IRISH_ETFS)
      expect(supportsIntraday(instrument.symbol)).toBe(false);
    for (const symbol of ['AAPL', 'SPY', 'EUR/USD', 'BTC/USD']) {
      expect(supportsIntraday(symbol)).toBe(true);
    }
  });
});

describe('getIrishEtf', () => {
  it('busca por símbolo canónico y normaliza', () => {
    expect(getIrishEtf('sxr8.de')?.providerSymbol).toBe('SXR8.DEX');
    expect(getIrishEtf('AAPL')).toBeUndefined();
  });
});
