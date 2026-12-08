import { MAX_TRANSACTION_NOTE } from '@invertir/shared';
import { describe, expect, it } from 'vitest';

import { MAX_SPLIT_FACTOR, parseTransactionInput, type TransactionData } from './transaction-input';

const TODAY = '2026-04-01';

const buy = (overrides: Record<string, unknown> = {}) => ({
  type: 'buy',
  symbol: 'AAPL',
  date: '2026-03-02',
  quantity: '10',
  price: '150.25',
  ...overrides,
});
const sell = (overrides: Record<string, unknown> = {}) => buy({ type: 'sell', ...overrides });
const dividend = (overrides: Record<string, unknown> = {}) => ({
  type: 'dividend',
  symbol: 'AAPL',
  date: '2026-03-02',
  amount: '12.5',
  ...overrides,
});
const split = (overrides: Record<string, unknown> = {}) => ({
  type: 'split',
  symbol: 'AAPL',
  date: '2026-03-02',
  splitFrom: 1,
  splitTo: 4,
  ...overrides,
});

function errorsOf(body: unknown, today = TODAY): string[] {
  const result = parseTransactionInput(body, today);
  if (result.ok) throw new Error(`Se esperaba un error y salió: ${JSON.stringify(result.value)}`);
  return result.errors;
}

function valueOf(body: unknown, today = TODAY): TransactionData {
  const result = parseTransactionInput(body, today);
  if (!result.ok) throw new Error(`Se esperaba que fuera válido: ${result.errors.join(' | ')}`);
  return result.value;
}

describe('parseTransactionInput: lo que sale bien', () => {
  it('compra: devuelve solo sus campos, con el resto en null y la comisión a "0"', () => {
    expect(valueOf(buy())).toEqual({
      symbol: 'AAPL',
      type: 'buy',
      date: '2026-03-02',
      quantity: '10',
      price: '150.25',
      amount: null,
      fee: '0',
      splitFrom: null,
      splitTo: null,
      fxRate: null,
      note: null,
    });
  });

  it('venta con comisión, tipo de cambio y nota', () => {
    expect(
      valueOf(sell({ fee: '1.5', fxRate: '1.0842', note: 'toma de ganancias' })),
    ).toMatchObject({
      type: 'sell',
      fee: '1.5',
      fxRate: '1.0842',
      note: 'toma de ganancias',
    });
  });

  it('dividendo: amount y no quantity ni price', () => {
    expect(valueOf(dividend({ fee: '1.88' }))).toEqual({
      symbol: 'AAPL',
      type: 'dividend',
      date: '2026-03-02',
      quantity: null,
      price: null,
      amount: '12.5',
      fee: '1.88',
      splitFrom: null,
      splitTo: null,
      fxRate: null,
      note: null,
    });
  });

  it('split: los dos factores enteros y sin comisión', () => {
    expect(valueOf(split())).toMatchObject({
      type: 'split',
      splitFrom: 1,
      splitTo: 4,
      quantity: null,
      price: null,
      amount: null,
      fee: '0',
      fxRate: null,
    });
    // Un split inverso (agrupación) también.
    expect(valueOf(split({ splitFrom: 10, splitTo: 1 }))).toMatchObject({
      splitFrom: 10,
      splitTo: 1,
    });
  });

  it('el símbolo se normaliza: mayúsculas y sin espacios', () => {
    expect(valueOf(buy({ symbol: ' aapl ' })).symbol).toBe('AAPL');
    expect(valueOf(buy({ symbol: 'brk.b' })).symbol).toBe('BRK.B');
    // Los espacios de dentro también se quitan (igual que en favoritos y en el buscador).
    expect(valueOf(buy({ symbol: 'aa pl' })).symbol).toBe('AAPL');
    expect(valueOf(buy({ symbol: 'btc/usd' })).symbol).toBe('BTC/USD');
  });

  it('la nota se recorta y, vacía, es null', () => {
    expect(valueOf(buy({ note: '  hola  ' })).note).toBe('hola');
    expect(valueOf(buy({ note: '' })).note).toBeNull();
    expect(valueOf(buy({ note: '   ' })).note).toBeNull();
    expect(valueOf(buy({ note: 'x'.repeat(MAX_TRANSACTION_NOTE) })).note).toHaveLength(
      MAX_TRANSACTION_NOTE,
    );
  });

  it('el precio y la comisión pueden ser cero (una acción regalada, sin comisión)', () => {
    expect(valueOf(buy({ price: '0', fee: '0.0' }))).toMatchObject({ price: '0', fee: '0.0' });
  });

  it('los textos decimales se conservan tal cual, sin pasar por número', () => {
    const data = valueOf(buy({ quantity: '0.0000000001', price: '999999999999.99999999' }));
    expect(data.quantity).toBe('0.0000000001');
    expect(data.price).toBe('999999999999.99999999');
  });

  it('la fecha de hoy y la de 1970 valen', () => {
    expect(valueOf(buy({ date: TODAY })).date).toBe(TODAY);
    expect(valueOf(buy({ date: '1970-01-01' })).date).toBe('1970-01-01');
    expect(valueOf(buy({ date: '2024-02-29' })).date).toBe('2024-02-29');
  });
});

describe('parseTransactionInput: el cuerpo y el tipo', () => {
  it.each([null, undefined, 'compra', 5, [], [buy()]])(
    'rechaza un cuerpo que no es un objeto: %j',
    (body) => {
      expect(errorsOf(body)).toEqual(['El cuerpo debe ser un objeto JSON con la operación']);
    },
  );

  it.each([undefined, null, 'purchase', 'BUY', 5, ['buy']])('rechaza el tipo %j', (type) => {
    const errors = errorsOf({ ...buy(), type });
    expect(errors).toEqual(['type es obligatorio y debe ser uno de: buy, sell, dividend, split']);
  });
});

describe('parseTransactionInput: campos que no tocan', () => {
  it.each([
    ['compra con amount', buy({ amount: '1' }), 'amount', 'una compra'],
    ['compra con splitFrom', buy({ splitFrom: 1 }), 'splitFrom', 'una compra'],
    ['venta con splitTo', sell({ splitTo: 2 }), 'splitTo', 'una venta'],
    ['dividendo con quantity', dividend({ quantity: '1' }), 'quantity', 'un dividendo'],
    ['dividendo con price', dividend({ price: '1' }), 'price', 'un dividendo'],
    ['split con quantity', split({ quantity: '1' }), 'quantity', 'un split'],
    ['split con price', split({ price: '1' }), 'price', 'un split'],
    ['split con amount', split({ amount: '1' }), 'amount', 'un split'],
    ['split con comisión', split({ fee: '0' }), 'fee', 'un split'],
    ['split con tipo de cambio', split({ fxRate: '1' }), 'fxRate', 'un split'],
    ['un campo desconocido', buy({ id: 5 }), 'id', 'una compra'],
    [
      'un campo desconocido (__proto__ como clave)',
      JSON.parse(
        '{"type":"buy","symbol":"AAPL","date":"2026-03-02","quantity":"1","price":"1","__proto__":{"x":1}}',
      ) as object,
      '__proto__',
      'una compra',
    ],
  ])('%s se rechaza', (_name, body, field, label) => {
    expect(errorsOf(body)).toContain(`El campo "${field}" no es válido para ${label}`);
  });

  it('aunque el campo sea nulo o vacío, si no toca se rechaza', () => {
    expect(errorsOf(buy({ amount: null }))).toContain(
      'El campo "amount" no es válido para una compra',
    );
    expect(errorsOf(split({ fee: '' }))).toContain('El campo "fee" no es válido para un split');
  });
});

describe('parseTransactionInput: símbolo', () => {
  it.each([undefined, null, 5, '', '   ', 'A'.repeat(21), 'AA..PL', '../x', 'A$', 'AAPL;'])(
    'rechaza el símbolo %j',
    (symbol) => {
      expect(errorsOf(buy({ symbol }))).toEqual([
        expect.stringContaining('symbol es obligatorio y debe ser un símbolo válido'),
      ]);
    },
  );
});

describe('parseTransactionInput: fecha', () => {
  it.each([
    undefined,
    null,
    20260302,
    '',
    '2026-3-2',
    '2026-02-30',
    '2026-13-01',
    '02/03/2026',
    '2026-03-02T00:00:00Z',
    ' 2026-03-02',
  ])('rechaza la fecha %j', (date) => {
    expect(errorsOf(buy({ date }))).toEqual([
      'date es obligatorio y debe ser una fecha real con formato AAAA-MM-DD',
    ]);
  });

  it('rechaza una fecha futura: mañana ya no vale', () => {
    expect(errorsOf(buy({ date: '2026-04-02' }))).toEqual([
      'date no puede ser futura (hoy es 2026-04-01)',
    ]);
    expect(errorsOf(buy({ date: '2099-01-01' }))).toEqual([
      'date no puede ser futura (hoy es 2026-04-01)',
    ]);
  });

  it('"hoy" es el que se pasa (el del usuario), no el de UTC', () => {
    // En UTC ya sería el 2, pero para el usuario todavía es el 1.
    expect(valueOf(buy({ date: '2026-04-01' }), '2026-04-01').date).toBe('2026-04-01');
    expect(errorsOf(buy({ date: '2026-04-02' }), '2026-04-01')).toHaveLength(1);
    expect(valueOf(buy({ date: '2026-04-02' }), '2026-04-02').date).toBe('2026-04-02');
  });

  it('rechaza una fecha anterior a 1970', () => {
    expect(errorsOf(buy({ date: '1969-12-31' }))).toEqual([
      'date no puede ser anterior a 1970-01-01',
    ]);
    expect(errorsOf(buy({ date: '1900-01-01' }))).toEqual([
      'date no puede ser anterior a 1970-01-01',
    ]);
  });
});

describe('parseTransactionInput: decimales', () => {
  it.each([
    ['quantity', 'cero', '0'],
    ['quantity', 'cero con decimales', '0.0'],
    ['quantity', 'negativo', '-1'],
    ['quantity', 'en notación científica', '1e3'],
    ['quantity', 'con más', '+1'],
    ['quantity', 'con espacios', ' 1'],
    ['quantity', 'con coma', '1,5'],
    ['quantity', 'sin parte entera', '.5'],
    ['quantity', 'sin decimales tras el punto', '5.'],
    ['quantity', 'con ceros a la izquierda', '007'],
    ['quantity', 'con 15 enteros', '1'.repeat(15)],
    ['quantity', 'con 11 decimales', '0.12345678901'],
    ['quantity', 'como número JSON', 10],
    ['quantity', 'nulo', null],
    ['quantity', 'vacío', ''],
    ['price', 'negativo', '-0.01'],
    ['price', 'con 13 enteros', '1'.repeat(13)],
    ['price', 'con 9 decimales', '1.123456789'],
    ['price', 'como número JSON', 150.25],
    ['fee', 'negativa', '-1'],
    ['fee', 'con 9 decimales', '0.123456789'],
    ['fee', 'nula', null],
    ['fxRate', 'cero', '0'],
    ['fxRate', 'negativo', '-1.1'],
    ['fxRate', 'con 11 enteros', '1'.repeat(11)],
    ['fxRate', 'con 11 decimales', '1.12345678901'],
    ['fxRate', 'nulo', null],
  ])('%s %s se rechaza', (field, _name, value) => {
    const errors = errorsOf(buy({ [field]: value }));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(field);
    expect(errors[0]).toContain('texto decimal sin signo, espacios ni notación científica');
  });

  it('el mensaje dice el máximo de enteros y decimales de cada campo', () => {
    expect(errorsOf(buy({ quantity: '0' }))[0]).toContain('hasta 14 enteros y 10 decimales');
    expect(errorsOf(buy({ price: '-1' }))[0]).toContain('hasta 12 enteros y 8 decimales');
    expect(errorsOf(buy({ fxRate: '0' }))[0]).toContain('hasta 10 enteros y 10 decimales');
  });

  it('quantity y price son obligatorios en una compra', () => {
    const withoutQuantity = { ...buy(), quantity: undefined };
    const withoutPrice = { ...buy(), price: undefined };
    expect(errorsOf(withoutQuantity)[0]).toContain('quantity es obligatorio');
    expect(errorsOf(withoutPrice)[0]).toContain('price es obligatorio');
    expect(errorsOf({ type: 'buy', symbol: 'AAPL', date: '2026-03-02' })).toHaveLength(2);
  });

  it('amount es obligatorio y mayor que cero en un dividendo', () => {
    const withoutAmount = { ...dividend(), amount: undefined };
    expect(errorsOf(withoutAmount)[0]).toContain('amount es obligatorio');
    expect(errorsOf(dividend({ amount: '0' }))[0]).toContain('mayor que cero');
    expect(errorsOf(dividend({ amount: '-5' }))).toHaveLength(1);
  });

  it('reúne todos los errores, no solo el primero', () => {
    const errors = errorsOf(
      buy({ symbol: '', date: 'x', quantity: '0', price: '-1', fee: '-1', note: 5, extra: 1 }),
    );
    expect(errors).toHaveLength(7);
  });
});

describe('parseTransactionInput: split', () => {
  it.each([
    ['sin splitFrom', split({ splitFrom: undefined })],
    ['sin splitTo', split({ splitTo: undefined })],
    ['con splitFrom cero', split({ splitFrom: 0 })],
    ['con splitTo negativo', split({ splitTo: -2 })],
    ['con un decimal', split({ splitTo: 1.5 })],
    ['con un texto', split({ splitTo: '4' })],
    ['con NaN', split({ splitTo: Number.NaN })],
    ['con Infinity', split({ splitTo: Number.POSITIVE_INFINITY })],
    ['con un factor mayor al máximo', split({ splitTo: MAX_SPLIT_FACTOR + 1 })],
    ['nulo', split({ splitFrom: null })],
  ])('%s se rechaza', (_name, body) => {
    expect(errorsOf(body)).toEqual([
      expect.stringMatching(
        /^split(From|To) es obligatorio y debe ser un número entero entre 1 y 1000000$/,
      ),
    ]);
  });

  it('el mismo factor en los dos lados no es un split', () => {
    expect(errorsOf(split({ splitFrom: 2, splitTo: 2 }))).toEqual([
      'splitTo debe ser distinto de splitFrom',
    ]);
  });

  it('admite el factor máximo', () => {
    expect(valueOf(split({ splitFrom: 1, splitTo: MAX_SPLIT_FACTOR })).splitTo).toBe(
      MAX_SPLIT_FACTOR,
    );
  });
});

describe('parseTransactionInput: nota', () => {
  it('rechaza una nota demasiado larga o que no es un texto', () => {
    expect(errorsOf(buy({ note: 'x'.repeat(MAX_TRANSACTION_NOTE + 1) }))).toEqual([
      `note admite como máximo ${MAX_TRANSACTION_NOTE} caracteres`,
    ]);
    expect(errorsOf(buy({ note: 5 }))).toEqual(['note debe ser un texto']);
    expect(errorsOf(buy({ note: null }))).toEqual(['note debe ser un texto']);
  });
});
