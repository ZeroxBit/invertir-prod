import { MarketDataError, type MarketDataErrorCode } from '@invertir/market-data';
import { UnrecoverableError } from 'bullmq';
import { describe, expect, it } from 'vitest';

import { blamesSymbol, classifyError, describeError, isRateLimit, toJobError } from './errors';

const error = (code: MarketDataErrorCode, options?: { retryable?: boolean }) =>
  new MarketDataError(code, `fallo ${code}`, options);

describe('toJobError', () => {
  it.each(['budget_exhausted', 'plan', 'auth', 'bad_request'] as const)(
    '%s no se reintenta (UnrecoverableError)',
    (code) => {
      const mapped = toJobError(error(code));

      expect(mapped).toBeInstanceOf(UnrecoverableError);
      expect(mapped.message).toContain(code);
    },
  );

  it.each(['rate_limit', 'network'] as const)('%s se reintenta (error normal)', (code) => {
    const mapped = toJobError(error(code));

    expect(mapped).not.toBeInstanceOf(UnrecoverableError);
    expect(mapped.message).toContain(code);
  });

  it('un error del proveedor se reintenta solo si es reintentable (5xx)', () => {
    expect(toJobError(error('provider', { retryable: true }))).not.toBeInstanceOf(
      UnrecoverableError,
    );
    expect(toJobError(error('provider', { retryable: false }))).toBeInstanceOf(UnrecoverableError);
  });

  it('not_found no se reintenta', () => {
    expect(toJobError(error('not_found'))).toBeInstanceOf(UnrecoverableError);
  });

  it('los códigos no reintentables mandan aunque se marque retryable', () => {
    expect(toJobError(error('plan', { retryable: true }))).toBeInstanceOf(UnrecoverableError);
  });

  it('un error cualquiera (por ejemplo, de la BD) se reintenta', () => {
    expect(toJobError(new Error('conexión perdida'))).not.toBeInstanceOf(UnrecoverableError);
  });

  it('conserva un UnrecoverableError ya construido', () => {
    const original = new UnrecoverableError('ya está');

    expect(toJobError(original)).toBe(original);
  });

  it('no filtra credenciales de URL en el mensaje', () => {
    const mapped = toJobError(new Error('no conecta con postgresql://usuario:secreto@host/db'));

    expect(mapped.message).not.toContain('secreto');
  });
});

describe('classifyError', () => {
  it('budget_exhausted y auth paran el job', () => {
    expect(classifyError(error('budget_exhausted'))).toBe('abort');
    expect(classifyError(error('auth'))).toBe('abort');
    expect(classifyError(new UnrecoverableError('x'))).toBe('abort');
  });

  it('plan, bad_request y not_found son propios del símbolo: se sigue con los demás', () => {
    expect(classifyError(error('plan'))).toBe('skip');
    expect(classifyError(error('bad_request'))).toBe('skip');
    expect(classifyError(error('not_found'))).toBe('skip');
  });

  it('los errores transitorios y los ajenos al proveedor se reintentan', () => {
    expect(classifyError(error('rate_limit'))).toBe('retry');
    expect(classifyError(error('network'))).toBe('retry');
    expect(classifyError(new Error('boom'))).toBe('retry');
    expect(classifyError('texto')).toBe('retry');
  });
});

describe('describeError', () => {
  it('incluye el código de un MarketDataError', () => {
    expect(describeError(error('rate_limit'))).toBe('rate_limit: fallo rate_limit');
  });

  it('incluye el nombre y oculta secretos en el resto', () => {
    const text = describeError(new TypeError('GET /query?apikey=ABC123 falló'));

    expect(text).toBe('TypeError: GET /query?apikey=*** falló');
  });

  it('usa el código si el mensaje viene vacío (ECONNREFUSED de ioredis)', () => {
    const refused = Object.assign(new Error(''), { code: 'ECONNREFUSED' });
    const aggregate = new AggregateError([refused], '');

    expect(describeError(refused)).toBe('Error: ECONNREFUSED');
    expect(describeError(aggregate)).toBe('AggregateError: ECONNREFUSED');
    expect(describeError(new Error(''))).toBe('Error');
  });

  it('no revela nada de un valor desconocido', () => {
    expect(describeError({ apiKey: 'ABC' })).toBe('error desconocido');
  });
});

describe('blamesSymbol e isRateLimit (qué fallos suman al freno de reintentos)', () => {
  it('rate_limit, budget_exhausted y auth no son culpa del símbolo', () => {
    for (const code of ['rate_limit', 'budget_exhausted', 'auth'] as const) {
      expect(blamesSymbol(error(code))).toBe(false);
    }
    expect(isRateLimit(error('rate_limit'))).toBe(true);
    expect(isRateLimit(error('network'))).toBe(false);
  });

  it('los fallos propios del símbolo y los transitorios sí cuentan', () => {
    for (const code of ['not_found', 'plan', 'bad_request', 'network'] as const) {
      expect(blamesSymbol(error(code))).toBe(true);
    }
    expect(blamesSymbol(error('provider', { retryable: true }))).toBe(true);
    expect(blamesSymbol(new Error('caída de la BD'))).toBe(true);
  });
});
