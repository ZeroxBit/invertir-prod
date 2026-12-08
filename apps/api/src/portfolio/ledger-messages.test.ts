import { MAX_OPEN_POSITIONS, isInsufficientQuantityError } from '@invertir/shared';
import { describe, expect, it } from 'vitest';

import { ledgerFailureException, MAX_OPEN_POSITIONS_ERROR } from './ledger-messages';
import type { LedgerFailure } from './ledger-rules';
import { InsufficientQuantityException, LedgerConflictException } from './portfolio.errors';

const insufficient = (overrides: Record<string, unknown> = {}): LedgerFailure =>
  ({
    ok: false,
    code: 'insufficient_quantity',
    instrumentId: 1,
    transactionId: 50,
    date: '2026-02-10',
    available: '6',
    requested: '8',
    ...overrides,
  }) as LedgerFailure;

const dividendFailure = (overrides: Record<string, unknown> = {}): LedgerFailure =>
  ({
    ok: false,
    code: 'dividend_without_position',
    instrumentId: 1,
    transactionId: 50,
    date: '2026-02-20',
    ...overrides,
  }) as LedgerFailure;

const context = (overrides: Record<string, unknown> = {}) => ({
  action: 'create' as const,
  transactionId: 50,
  symbol: 'AAPL',
  ...overrides,
});

describe('ledgerFailureException: venta sin unidades suficientes', () => {
  it('la propia venta: lo que pedías y lo que tenías ese día', () => {
    const error = ledgerFailureException(insufficient(), context());
    expect(error).toBeInstanceOf(InsufficientQuantityException);
    expect(error.getStatus()).toBe(409);
    const body = error.getResponse();
    expect(isInsufficientQuantityError(body)).toBe(true);
    expect(body).toEqual({
      statusCode: 409,
      error: 'Conflict',
      code: 'insufficient_quantity',
      message: 'No puedes vender 8 AAPL el 10 de febrero de 2026: ese día solo tenías 6.',
      details: { symbol: 'AAPL', date: '2026-02-10', available: '6', requested: '8' },
    });
  });

  it('la fecha del mensaje se lee en español (día sin cero) y la de details sigue en ISO', () => {
    const body = ledgerFailureException(
      insufficient({ date: '2026-03-01', available: '0', requested: '11' }),
      context(),
    ).getResponse();
    expect(body).toMatchObject({
      message: 'No puedes vender 11 AAPL el 1 de marzo de 2026: ese día no tenías ninguna.',
      details: { date: '2026-03-01' },
    });
    expect((body as { message: string }).message).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });

  it('en todos los mensajes de 409 con fecha, la del mensaje es legible y la de details es ISO', () => {
    const cases = [
      ledgerFailureException(insufficient({ date: '2026-03-01' }), context()),
      ledgerFailureException(insufficient({ date: '2026-03-01' }), context({ action: 'delete' })),
      ledgerFailureException(insufficient({ date: '2026-03-01', transactionId: 99 }), context()),
      ledgerFailureException(dividendFailure({ date: '2026-03-01' }), context()),
      ledgerFailureException(
        dividendFailure({ date: '2026-03-01', transactionId: 99 }),
        context({ action: 'update' }),
      ),
    ];
    for (const error of cases) {
      const body = error.getResponse() as { message: string; details: { date: string } };
      expect(body.message).toContain('1 de marzo de 2026');
      expect(body.message).not.toMatch(/\d{4}-\d{2}-\d{2}/);
      expect(body.details.date).toBe('2026-03-01');
    }
  });

  it('si no tenías nada, lo dice así (también con ceros decimales)', () => {
    for (const available of ['0', '0.0', '0.00000000']) {
      const body = ledgerFailureException(insufficient({ available }), context()).getResponse();
      expect((body as { message: string }).message).toBe(
        'No puedes vender 8 AAPL el 10 de febrero de 2026: ese día no tenías ninguna.',
      );
    }
  });

  it('al editar la propia venta, el mensaje es el mismo', () => {
    const body = ledgerFailureException(
      insufficient(),
      context({ action: 'update' }),
    ).getResponse();
    expect((body as { message: string }).message).toContain('No puedes vender 8 AAPL');
  });

  it('otra venta posterior al guardar o editar: el problema es esa venta', () => {
    const failure = insufficient({ transactionId: 99 });
    for (const action of ['create', 'update'] as const) {
      const body = ledgerFailureException(failure, context({ action })).getResponse();
      expect((body as { message: string }).message).toBe(
        'No se puede guardar este cambio: la venta de 8 AAPL del 10 de febrero de 2026 se quedaría sin unidades suficientes (solo tendrías 6). Ajusta o borra antes esa venta.',
      );
    }
  });

  it('al borrar una compra: "No se puede borrar", aunque la venta tenga el mismo id que la operación', () => {
    // Al borrar, la operación ya no está en el libro: nunca es "la propia" operación.
    const body = ledgerFailureException(
      insufficient({ available: '0', transactionId: 50 }),
      context({ action: 'delete' }),
    ).getResponse();
    expect((body as { message: string }).message).toBe(
      'No se puede borrar esta operación: la venta de 8 AAPL del 10 de febrero de 2026 se quedaría sin unidades suficientes (no tendrías ninguna). Ajusta o borra antes esa venta.',
    );
  });

  it('usa el símbolo del contexto (el del instrumento del fallo)', () => {
    const body = ledgerFailureException(insufficient(), context({ symbol: 'MSFT' })).getResponse();
    expect(body).toMatchObject({ details: { symbol: 'MSFT' } });
  });
});

describe('ledgerFailureException: dividendo sin compra', () => {
  it('el propio dividendo', () => {
    const error = ledgerFailureException(dividendFailure(), context());
    expect(error).toBeInstanceOf(LedgerConflictException);
    expect(error.getStatus()).toBe(409);
    expect(error.getResponse()).toEqual({
      statusCode: 409,
      error: 'Conflict',
      code: 'dividend_without_position',
      message:
        'No puedes registrar un dividendo de AAPL el 20 de febrero de 2026: ese día todavía no tenías ninguna posición (falta una compra anterior).',
      details: { symbol: 'AAPL', date: '2026-02-20' },
    });
  });

  it('otro dividendo que se queda sin compra, al borrar o editar', () => {
    const failure = dividendFailure({ transactionId: 77 });
    expect(
      (
        ledgerFailureException(failure, context({ action: 'delete' })).getResponse() as {
          message: string;
        }
      ).message,
    ).toBe(
      'No se puede borrar esta operación: el dividendo de AAPL del 20 de febrero de 2026 se quedaría sin una compra anterior. Ajusta o borra antes ese dividendo.',
    );
    expect(
      (
        ledgerFailureException(failure, context({ action: 'update' })).getResponse() as {
          message: string;
        }
      ).message,
    ).toContain('No se puede guardar este cambio: el dividendo de AAPL');
  });
});

describe('ledgerFailureException: máximo de posiciones', () => {
  it('409 con el máximo', () => {
    const error = ledgerFailureException(
      { code: 'max_open_positions', open: MAX_OPEN_POSITIONS + 1 },
      context(),
    );
    expect(error.getResponse()).toEqual({
      statusCode: 409,
      error: 'Conflict',
      code: 'max_open_positions',
      message: MAX_OPEN_POSITIONS_ERROR,
      details: { maxOpenPositions: MAX_OPEN_POSITIONS },
    });
    expect(MAX_OPEN_POSITIONS_ERROR).toBe(
      `Has alcanzado el máximo de ${MAX_OPEN_POSITIONS} posiciones abiertas: vende alguna antes de abrir otra`,
    );
  });
});
