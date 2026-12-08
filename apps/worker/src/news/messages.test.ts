import { FundamentalsError } from '@invertir/fundamentals';
import { describe, expect, it } from 'vitest';

import {
  MSG_AUTH,
  MSG_BAD_REQUEST,
  MSG_GENERIC,
  MSG_NO_KEY,
  MSG_NO_PLAN,
  MSG_NO_PLAN_CATEGORY,
  finalFailureFor,
  isRetryable,
} from './messages';

describe('finalFailureFor', () => {
  it('plan: no disponible con el plan gratuito', () => {
    expect(finalFailureFor(new FundamentalsError('plan', 'x', { status: 403 }))).toEqual({
      status: 'unavailable',
      message: 'Finnhub no da noticias de este valor con el plan gratuito.',
    });
    expect(MSG_NO_PLAN).toContain('plan gratuito');
  });

  it('bad_request: también no disponible, con su propio texto', () => {
    expect(finalFailureFor(new FundamentalsError('bad_request', 'x'))).toEqual({
      status: 'unavailable',
      message: MSG_BAD_REQUEST,
    });
  });

  it('en una categoría general el mensaje no habla de «este valor»', () => {
    for (const code of ['plan', 'bad_request'] as const) {
      const failure = finalFailureFor(new FundamentalsError(code, 'x'), true);
      expect(failure).toEqual({ status: 'unavailable', message: MSG_NO_PLAN_CATEGORY });
    }
    expect(MSG_NO_PLAN_CATEGORY).not.toContain('valor');
  });

  it('auth y config: error que dice que la clave no es válida', () => {
    for (const code of ['auth', 'config'] as const) {
      expect(finalFailureFor(new FundamentalsError(code, 'x'))).toEqual({
        status: 'error',
        message: MSG_AUTH,
      });
    }
    expect(MSG_AUTH).toContain('FINNHUB_API_KEY');
  });

  it('el resto de fallos: error con el mensaje genérico', () => {
    for (const error of [
      new FundamentalsError('rate_limit', 'x'),
      new FundamentalsError('network', 'x'),
      new FundamentalsError('provider', 'x'),
      new Error('boom'),
      'texto',
    ]) {
      expect(finalFailureFor(error)).toEqual({ status: 'error', message: MSG_GENERIC });
    }
  });

  it('nunca incluye el texto original del error', () => {
    const secret = 'https://finnhub.io/api/v1/news?token=SECRETO';
    for (const code of ['plan', 'bad_request', 'auth', 'config', 'network', 'provider'] as const) {
      const failure = finalFailureFor(new FundamentalsError(code, secret));
      expect(failure.message).not.toContain('SECRETO');
      expect(failure.message).not.toContain('finnhub.io');
    }
  });
});

describe('isRetryable', () => {
  it('un error de Finnhub usa su propia marca', () => {
    expect(isRetryable(new FundamentalsError('network', 'x'))).toBe(true);
    expect(isRetryable(new FundamentalsError('rate_limit', 'x'))).toBe(true);
    expect(isRetryable(new FundamentalsError('plan', 'x'))).toBe(false);
    expect(isRetryable(new FundamentalsError('auth', 'x'))).toBe(false);
    expect(isRetryable(new FundamentalsError('provider', 'x', { retryable: true }))).toBe(true);
  });

  it('cualquier otro error se considera reintentable', () => {
    expect(isRetryable(new Error('la BD se cayó'))).toBe(true);
  });
});

describe('MSG_NO_KEY', () => {
  it('dice que falta FINNHUB_API_KEY en el .env y que hay que reiniciar', () => {
    expect(MSG_NO_KEY).toContain('FINNHUB_API_KEY');
    expect(MSG_NO_KEY).toContain('.env');
    expect(MSG_NO_KEY).toContain('reinicia');
  });
});
