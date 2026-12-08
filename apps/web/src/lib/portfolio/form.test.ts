import type { InstrumentSummary, PortfolioTransaction } from '@invertir/shared';
import { describe, expect, it } from 'vitest';
import { AAPL, CSPX, EURUSD, SAP, makeTransaction } from '@/components/portfolio/test-fixtures';
import { decFormat, decFromCanonical } from '@/lib/decimal';
import {
  allowsFxRate,
  buildTransactionInput,
  describeSplit,
  emptyFormValues,
  isPenceCurrency,
  penceToPounds,
  isValidIsoDate,
  todayLocal,
  transactionTotal,
  valuesFromTransaction,
  type TransactionFormValues,
} from './form';

const TODAY = '2026-12-07';

function values(overrides: Partial<TransactionFormValues> = {}): TransactionFormValues {
  return { ...emptyFormValues({ instrument: AAPL, today: TODAY }), ...overrides };
}

describe('todayLocal', () => {
  it('usa la fecha local del navegador, no la de UTC', () => {
    // 23:30 del 7 de diciembre en hora local (se construye con componentes locales).
    expect(todayLocal(new Date(2026, 11, 7, 23, 30))).toBe('2026-12-07');
    // 00:10 del 8 de diciembre en hora local.
    expect(todayLocal(new Date(2026, 11, 8, 0, 10))).toBe('2026-12-08');
  });

  it('rellena mes y día con ceros', () => {
    expect(todayLocal(new Date(2026, 0, 5, 12))).toBe('2026-01-05');
  });
});

describe('isValidIsoDate', () => {
  it('acepta fechas que existen', () => {
    expect(isValidIsoDate('2026-12-07')).toBe(true);
    expect(isValidIsoDate('2024-02-29')).toBe(true);
  });

  it('rechaza fechas que no existen o mal escritas', () => {
    expect(isValidIsoDate('2026-02-30')).toBe(false);
    expect(isValidIsoDate('2025-02-29')).toBe(false);
    expect(isValidIsoDate('2026-13-01')).toBe(false);
    expect(isValidIsoDate('07/12/2026')).toBe(false);
    expect(isValidIsoDate('')).toBe(false);
  });
});

describe('divisas', () => {
  it('GBX es la divisa en peniques', () => {
    expect(isPenceCurrency('GBX')).toBe(true);
    expect(isPenceCurrency(' gbx ')).toBe(true);
    expect(isPenceCurrency('GBP')).toBe(false);
    expect(isPenceCurrency(null)).toBe(false);
  });

  it('100 GBX son 1 GBP: la conversión es exacta', () => {
    const pounds = (text: string) => decFormat(penceToPounds(decFromCanonical(text)), 2);
    expect(pounds('83000')).toBe('830.00');
    expect(pounds('83002.5')).toBe('830.03');
    expect(pounds('1')).toBe('0.01');
    expect(pounds('0.4')).toBe('0.00');
    expect(penceToPounds({ units: 8300000n, scale: 2 })).toEqual({ units: 8300000n, scale: 4 });
  });

  it('el tipo de cambio manual solo aplica si la divisa no es el dólar', () => {
    expect(allowsFxRate(AAPL)).toBe(false);
    expect(allowsFxRate(SAP)).toBe(true);
    expect(allowsFxRate(CSPX)).toBe(true);
    expect(allowsFxRate(null)).toBe(false);
  });
});

describe('emptyFormValues', () => {
  it('es una compra de hoy, sin instrumento', () => {
    const empty = emptyFormValues({ today: TODAY });
    expect(empty).toMatchObject({
      type: 'buy',
      instrument: null,
      date: TODAY,
      quantity: '',
      note: '',
    });
  });

  it('lleva el instrumento y el tipo que se piden', () => {
    expect(emptyFormValues({ instrument: AAPL, type: 'dividend', today: TODAY })).toMatchObject({
      type: 'dividend',
      instrument: AAPL,
    });
  });
});

describe('valuesFromTransaction', () => {
  it('pasa la operación al formulario, sin ceros de más y sin comisión cero', () => {
    const tx: PortfolioTransaction = makeTransaction({
      quantity: '10.5000',
      price: '150.2500',
      fee: '0.00000000',
      note: 'Mi nota',
    });
    expect(valuesFromTransaction(tx)).toMatchObject({
      type: 'buy',
      instrument: AAPL,
      date: '2026-11-03',
      quantity: '10.5',
      price: '150.25',
      fee: '',
      amount: '',
      fxRate: '',
      note: 'Mi nota',
    });
  });

  it('conserva una comisión distinta de cero y el tipo de cambio', () => {
    const tx = makeTransaction({ instrument: SAP, fee: '1.5000', fxRate: '1.0850000000' });
    expect(valuesFromTransaction(tx)).toMatchObject({ fee: '1.5', fxRate: '1.085' });
  });

  it('un split lleva sus dos números como texto', () => {
    const tx = makeTransaction({
      type: 'split',
      quantity: null,
      price: null,
      fee: '0',
      splitFrom: 1,
      splitTo: 4,
    });
    expect(valuesFromTransaction(tx)).toMatchObject({
      type: 'split',
      splitFrom: '1',
      splitTo: '4',
    });
  });

  it('un dividendo lleva su importe', () => {
    const tx = makeTransaction({
      type: 'dividend',
      quantity: null,
      price: null,
      amount: '12.3400',
    });
    expect(valuesFromTransaction(tx)).toMatchObject({ type: 'dividend', amount: '12.34' });
  });
});

describe('buildTransactionInput: compra y venta', () => {
  it('arma el cuerpo con los importes como TEXTO canónico', () => {
    const result = buildTransactionInput(
      values({ quantity: '10,5', price: '150.250', fee: '1.00', note: '  mi nota  ' }),
      TODAY,
    );
    expect(result).toEqual({
      ok: true,
      input: {
        symbol: 'AAPL',
        type: 'buy',
        date: TODAY,
        quantity: '10.5',
        price: '150.25',
        fee: '1',
        note: 'mi nota',
      },
    });
    if (result.ok && result.input.type === 'buy') {
      expect(typeof result.input.quantity).toBe('string');
      expect(typeof result.input.price).toBe('string');
    }
  });

  it('una venta lleva el mismo cuerpo con type "sell"', () => {
    const result = buildTransactionInput(
      values({ type: 'sell', quantity: '2', price: '190' }),
      TODAY,
    );
    expect(result).toEqual({
      ok: true,
      input: { symbol: 'AAPL', type: 'sell', date: TODAY, quantity: '2', price: '190' },
    });
  });

  it('no manda comisión, nota ni tipo de cambio si están vacíos', () => {
    const result = buildTransactionInput(values({ quantity: '1', price: '1' }), TODAY);
    expect(result.ok && 'fee' in result.input).toBe(false);
    expect(result.ok && 'note' in result.input).toBe(false);
    expect(result.ok && 'fxRate' in result.input).toBe(false);
  });

  it('manda el tipo de cambio solo si la divisa no es el dólar', () => {
    const eur = buildTransactionInput(
      values({ instrument: SAP, quantity: '1', price: '120', fxRate: '1,08' }),
      TODAY,
    );
    expect(eur).toMatchObject({ ok: true, input: { symbol: 'SAP', fxRate: '1.08' } });

    const usd = buildTransactionInput(
      values({ quantity: '1', price: '120', fxRate: '1.085' }),
      TODAY,
    );
    expect(usd.ok && 'fxRate' in usd.input).toBe(false);
  });

  it('pide cantidad y precio, y la cantidad no puede ser cero; el precio sí (acciones regaladas)', () => {
    expect(buildTransactionInput(values(), TODAY)).toEqual({
      ok: false,
      errors: { quantity: 'Escribe un número', price: 'Escribe un número' },
    });
    expect(buildTransactionInput(values({ quantity: '0', price: '10' }), TODAY)).toEqual({
      ok: false,
      errors: { quantity: 'Debe ser mayor que cero' },
    });
    expect(buildTransactionInput(values({ quantity: '1', price: '0' }), TODAY).ok).toBe(true);
  });

  it('devuelve el error de cada campo a la vez', () => {
    const result = buildTransactionInput(
      values({ quantity: '1,234', price: 'abc', fee: '-1', date: '' }),
      TODAY,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(Object.keys(result.errors).sort()).toEqual(['date', 'fee', 'price', 'quantity']);
    expect(result.errors.quantity).toContain('ambiguo');
    expect(result.errors.fee).toBe('No puede ser negativo');
  });

  it('exige instrumento', () => {
    const result = buildTransactionInput(
      values({ instrument: null, quantity: '1', price: '1' }),
      TODAY,
    );
    expect(result).toEqual({ ok: false, errors: { instrument: 'Elige el instrumento' } });
  });

  it('no admite fechas futuras, inexistentes ni vacías, y sí la de hoy', () => {
    const base = { quantity: '1', price: '1' };
    expect(buildTransactionInput(values({ ...base, date: '2026-12-08' }), TODAY)).toEqual({
      ok: false,
      errors: { date: 'No puede ser una fecha futura' },
    });
    expect(buildTransactionInput(values({ ...base, date: '2026-02-30' }), TODAY)).toEqual({
      ok: false,
      errors: { date: 'La fecha no es válida' },
    });
    expect(buildTransactionInput(values({ ...base, date: '' }), TODAY)).toEqual({
      ok: false,
      errors: { date: 'Escribe la fecha' },
    });
    expect(buildTransactionInput(values({ ...base, date: TODAY }), TODAY).ok).toBe(true);
    expect(buildTransactionInput(values({ ...base, date: '2020-01-02' }), TODAY).ok).toBe(true);
  });

  it('limita la nota a 500 caracteres', () => {
    const base = { quantity: '1', price: '1' };
    expect(buildTransactionInput(values({ ...base, note: 'a'.repeat(500) }), TODAY).ok).toBe(true);
    const long = buildTransactionInput(values({ ...base, note: 'a'.repeat(501) }), TODAY);
    expect(long).toMatchObject({ ok: false, errors: { note: expect.stringContaining('500') } });
  });

  it('un tipo de cambio como "1,085" es ambiguo y se pide aclararlo (no se adivina)', () => {
    const result = buildTransactionInput(
      values({ instrument: SAP, quantity: '1', price: '1', fxRate: '1,085' }),
      TODAY,
    );
    expect(result).toMatchObject({
      ok: false,
      errors: { fxRate: expect.stringContaining('ambiguo') },
    });
  });

  it('un tipo de cambio escrito pero cero o inválido se rechaza', () => {
    const base = { instrument: SAP, quantity: '1', price: '1' };
    expect(buildTransactionInput(values({ ...base, fxRate: '0' }), TODAY)).toMatchObject({
      ok: false,
      errors: { fxRate: 'Debe ser mayor que cero' },
    });
    expect(buildTransactionInput(values({ ...base, fxRate: '1,085,0' }), TODAY).ok).toBe(false);
  });

  it('ignora los campos de otros tipos de operación que se quedaron escritos', () => {
    const result = buildTransactionInput(
      values({ quantity: '1', price: '2', amount: 'basura', splitFrom: 'x', splitTo: 'y' }),
      TODAY,
    );
    expect(result.ok).toBe(true);
  });
});

describe('buildTransactionInput: dividendo', () => {
  it('lleva importe y, si hay, retención como comisión', () => {
    expect(
      buildTransactionInput(values({ type: 'dividend', amount: '12,34', fee: '1.5' }), TODAY),
    ).toEqual({
      ok: true,
      input: { symbol: 'AAPL', type: 'dividend', date: TODAY, amount: '12.34', fee: '1.5' },
    });
  });

  it('el importe es obligatorio y mayor que cero', () => {
    expect(buildTransactionInput(values({ type: 'dividend' }), TODAY)).toEqual({
      ok: false,
      errors: { amount: 'Escribe un número' },
    });
    expect(buildTransactionInput(values({ type: 'dividend', amount: '0' }), TODAY)).toEqual({
      ok: false,
      errors: { amount: 'Debe ser mayor que cero' },
    });
  });

  it('no manda cantidad ni precio', () => {
    const result = buildTransactionInput(
      values({ type: 'dividend', amount: '5', quantity: '10', price: '2' }),
      TODAY,
    );
    expect(result.ok && 'quantity' in result.input).toBe(false);
    expect(result.ok && 'price' in result.input).toBe(false);
  });
});

describe('buildTransactionInput: split', () => {
  it('lleva "de N a M" como enteros', () => {
    expect(
      buildTransactionInput(values({ type: 'split', splitFrom: '1', splitTo: '4' }), TODAY),
    ).toEqual({
      ok: true,
      input: { symbol: 'AAPL', type: 'split', date: TODAY, splitFrom: 1, splitTo: 4 },
    });
  });

  it('también vale una agrupación (4 a 1)', () => {
    expect(
      buildTransactionInput(values({ type: 'split', splitFrom: '4', splitTo: '1' }), TODAY).ok,
    ).toBe(true);
  });

  it('pide los dos números, enteros y positivos', () => {
    expect(buildTransactionInput(values({ type: 'split' }), TODAY)).toEqual({
      ok: false,
      errors: { splitFrom: 'Escribe un número entero', splitTo: 'Escribe un número entero' },
    });
    expect(
      buildTransactionInput(values({ type: 'split', splitFrom: '1.5', splitTo: '0' }), TODAY),
    ).toMatchObject({
      ok: false,
      errors: { splitFrom: expect.any(String), splitTo: 'Debe ser mayor que cero' },
    });
  });

  it('los dos números no pueden ser iguales', () => {
    expect(
      buildTransactionInput(values({ type: 'split', splitFrom: '2', splitTo: '2' }), TODAY),
    ).toEqual({ ok: false, errors: { splitTo: 'Debe ser distinto del número de antes' } });
  });
});

describe('transactionTotal', () => {
  const total = (overrides: Partial<TransactionFormValues>) => {
    const result = transactionTotal(values(overrides));
    return result ? { label: result.label, text: decFormat(result.amount, 2) } : null;
  };

  it('compra: cantidad × precio + comisión', () => {
    expect(total({ quantity: '10', price: '150.25', fee: '1.5' })).toEqual({
      label: 'Costo total (con comisión)',
      text: '1,504.00',
    });
  });

  it('venta: cantidad × precio − comisión', () => {
    expect(total({ type: 'sell', quantity: '10', price: '150.25', fee: '1.5' })).toEqual({
      label: 'Ingreso neto (sin comisión)',
      text: '1,501.00',
    });
  });

  it('dividendo: importe − retención', () => {
    expect(total({ type: 'dividend', amount: '12.34', fee: '2' })).toEqual({
      label: 'Dividendo neto (sin retención)',
      text: '10.34',
    });
  });

  it('suma decimales exactos (0.1 × 3 son 0.3, no 0.30000000000000004)', () => {
    const result = transactionTotal(values({ quantity: '3', price: '0.1' }));
    expect(result && decFormat(result.amount, 2)).toBe('0.30');
    expect(result?.amount).toEqual({ units: 3n, scale: 1 });
  });

  it('con coma decimal funciona igual que con punto', () => {
    expect(total({ quantity: '2,5', price: '10,5' })?.text).toBe('26.25');
  });

  it('sin comisión cuenta como cero', () => {
    expect(total({ quantity: '2', price: '10' })?.text).toBe('20.00');
  });

  it('es null si falta algo o no se entiende, y en un split', () => {
    expect(total({ quantity: '', price: '10' })).toBeNull();
    expect(total({ quantity: '2', price: '' })).toBeNull();
    expect(total({ quantity: '1,234', price: '10' })).toBeNull();
    expect(total({ quantity: '2', price: '10', fee: 'abc' })).toBeNull();
    expect(total({ type: 'dividend', amount: '' })).toBeNull();
    expect(total({ type: 'split', splitFrom: '1', splitTo: '4' })).toBeNull();
  });
});

describe('describeSplit', () => {
  it('una división: de 1 a 4', () => {
    expect(describeSplit(1, 4)).toBe(
      'División: cada 1 acción pasa a ser 4. Con 10 acciones tendrías 40.',
    );
  });

  it('una agrupación: de 4 a 1 (con decimales)', () => {
    expect(describeSplit(4, 1)).toBe(
      'Agrupación: cada 4 acciones pasan a ser 1. Con 10 acciones tendrías 2.5.',
    );
  });

  it('de 3 a 2 da 6.67', () => {
    expect(describeSplit(3, 2)).toContain('tendrías 6.67.');
  });
});

describe('instrumentos distintos', () => {
  it('un instrumento de divisas no se considera de cartera, pero el formulario no lo valida aquí', () => {
    const forex: InstrumentSummary = EURUSD;
    expect(allowsFxRate(forex)).toBe(false);
  });
});
