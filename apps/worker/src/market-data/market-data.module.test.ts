import { MarketDataError } from '@invertir/market-data';
import { describe, expect, it } from 'vitest';

import { describeProviderError } from './market-data.module';

describe('describeProviderError', () => {
  it('un símbolo que falla dentro de un proveedor: nombra proveedor, símbolo, código y mensaje', () => {
    const error = new MarketDataError('provider', 'Invalid API call. Please retry', {
      retryable: true,
    });

    expect(describeProviderError(error, { provider: 'alphavantage', symbols: ['VUSA.L'] })).toBe(
      'alphavantage: sin cotización para 1 símbolo (VUSA.L): provider: Invalid API call. Please retry',
    );
  });

  it('un proveedor que falla del todo: vale el mismo texto, sin decir que se usan las del otro', () => {
    const error = new MarketDataError('budget_exhausted', 'se agotó el cupo diario');

    const text = describeProviderError(error, {
      provider: 'twelvedata',
      symbols: ['AAPL', 'MSFT'],
    });

    expect(text).toBe(
      'twelvedata: sin cotización para 2 símbolos (AAPL, MSFT): budget_exhausted: se agotó el cupo diario',
    );
    expect(text).not.toContain('otro proveedor');
  });

  it('recorta la lista a 5 símbolos', () => {
    const symbols = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];

    expect(
      describeProviderError(new Error('boom'), { provider: 'alphavantage', symbols }),
    ).toContain('7 símbolos (A, B, C, D, E, ...)');
  });

  it('no deja pasar claves de API del mensaje', () => {
    const error = new Error('GET https://x.test/query?apikey=SECRETO123&symbol=A falló');

    expect(
      describeProviderError(error, { provider: 'alphavantage', symbols: ['A'] }),
    ).not.toContain('SECRETO123');
  });
});
