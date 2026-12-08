import { MAX_ALERT_NOTE } from '@invertir/shared';
import { describe, expect, it } from 'vitest';

import { parseCondition, parseCreateAlert, parseUpdateAlert } from './alert-input';

const price = (overrides: Record<string, unknown> = {}) => ({
  kind: 'price',
  direction: 'above',
  threshold: '200',
  ...overrides,
});
const changePercent = (overrides: Record<string, unknown> = {}) => ({
  kind: 'change_percent',
  direction: 'above',
  threshold: '3',
  ...overrides,
});
const rsi = (overrides: Record<string, unknown> = {}) => ({
  kind: 'rsi',
  direction: 'below',
  threshold: '30',
  ...overrides,
});
const sma = (overrides: Record<string, unknown> = {}) => ({
  kind: 'sma',
  direction: 'above',
  period: 200,
  ...overrides,
});

function conditionErrors(condition: unknown): string[] {
  const errors: string[] = [];
  const result = parseCondition(condition, errors);
  expect(result).toBeNull();
  expect(errors.length).toBeGreaterThan(0);
  return errors;
}

describe('parseCondition: lo que sale bien', () => {
  it.each([
    ['precio', price()],
    ['precio con decimales', price({ threshold: '0.00000001' })],
    ['precio con el máximo', price({ threshold: '999999999999.99999999' })],
    ['cambio % por encima', changePercent({ threshold: '0.5' })],
    ['cambio % por debajo', changePercent({ direction: 'below', threshold: '-3' })],
    [
      'cambio % por debajo con decimales',
      changePercent({ direction: 'below', threshold: '-0.25' }),
    ],
    ['RSI', rsi()],
    ['RSI con decimales', rsi({ threshold: '99.99999999' })],
    ['RSI mínimo', rsi({ threshold: '0.00000001' })],
    ['media de 20', sma({ period: 20 })],
    ['media de 50', sma({ period: 50, direction: 'below' })],
    ['media de 100', sma({ period: 100 })],
    ['media de 200', sma()],
  ])('%s', (_name, condition) => {
    const errors: string[] = [];
    expect(parseCondition(condition, errors)).toEqual(condition);
    expect(errors).toEqual([]);
  });

  it('devuelve una copia limpia', () => {
    const input = price();
    const errors: string[] = [];
    const result = parseCondition(input, errors);
    expect(result).not.toBe(input);
  });
});

describe('parseCondition: umbral', () => {
  it.each([
    ['precio cero', price({ threshold: '0' })],
    ['precio cero con decimales', price({ threshold: '0.000' })],
    ['precio negativo', price({ threshold: '-1' })],
    ['precio con más', price({ threshold: '+1' })],
    ['precio en notación científica', price({ threshold: '1e3' })],
    ['precio con espacios', price({ threshold: ' 200' })],
    ['precio con 13 enteros', price({ threshold: '1'.repeat(13) })],
    ['precio con 9 decimales', price({ threshold: '1.123456789' })],
    ['precio como número', price({ threshold: 200 })],
    ['precio sin umbral', { kind: 'price', direction: 'above' }],
    ['precio con umbral nulo', price({ threshold: null })],
    ['cambio % cero', changePercent({ threshold: '0' })],
    ['cambio % cero negativo', changePercent({ direction: 'below', threshold: '-0' })],
    ['cambio % por encima con signo menos', changePercent({ threshold: '-3' })],
    ['cambio % por debajo sin signo', changePercent({ direction: 'below', threshold: '3' })],
    ['cambio % por encima con signo más', changePercent({ threshold: '+3' })],
    ['cambio % con dos signos', changePercent({ direction: 'below', threshold: '--3' })],
    ['cambio % con 13 enteros', changePercent({ threshold: '1'.repeat(13) })],
    ['RSI cero', rsi({ threshold: '0' })],
    ['RSI 100', rsi({ threshold: '100' })],
    ['RSI 100.0', rsi({ threshold: '100.0' })],
    ['RSI mayor que 100', rsi({ threshold: '150' })],
    ['RSI negativo', rsi({ threshold: '-5' })],
    ['RSI en notación científica', rsi({ threshold: '3e1' })],
  ])('rechaza %s', (_name, condition) => {
    expect(conditionErrors(condition).join(' ')).toContain('condition.threshold');
  });

  it('el mensaje del cambio % explica la regla del signo', () => {
    expect(conditionErrors(changePercent({ threshold: '-3' }))[0]).toContain(
      'mayor que cero con direction above y menor que cero con below',
    );
  });
});

describe('parseCondition: tipo, dirección, periodo y campos de más', () => {
  it.each([null, undefined, 'price', 5, [], [price()]])(
    'rechaza una condición que es %j',
    (value) => {
      expect(conditionErrors(value)[0]).toContain('condition es obligatorio y debe ser un objeto');
    },
  );

  it.each([undefined, null, 'volume', 'PRICE', 5])('rechaza el tipo %j', (kind) => {
    expect(conditionErrors(price({ kind }))[0]).toBe(
      'condition.kind es obligatorio y debe ser uno de: price, change_percent, rsi, sma',
    );
  });

  it.each([undefined, null, 'up', 'ABOVE', 1])('rechaza la dirección %j', (direction) => {
    expect(conditionErrors(price({ direction })).join(' ')).toContain(
      'condition.direction es obligatorio y debe ser uno de: above, below',
    );
  });

  it.each([undefined, null, 14, 30, 201, '200', 0, -20, 20.5])(
    'rechaza el periodo %j de la media',
    (period) => {
      expect(conditionErrors(sma({ period }))[0]).toContain('condition.period es obligatorio');
    },
  );

  it.each([
    [
      'la media con umbral',
      sma({ threshold: '5' }),
      'condition.threshold',
      'una alerta de media móvil',
    ],
    ['el precio con periodo', price({ period: 20 }), 'condition.period', 'una alerta de precio'],
    ['el RSI con periodo', rsi({ period: 14 }), 'condition.period', 'una alerta de RSI'],
    [
      'el cambio % con periodo',
      changePercent({ period: 14 }),
      'condition.period',
      'una alerta de cambio % del día',
    ],
    ['un campo desconocido', price({ extra: 1 }), 'condition.extra', 'una alerta de precio'],
  ])('rechaza %s', (_name, condition, field, label) => {
    expect(conditionErrors(condition)).toContain(`El campo "${field}" no es válido para ${label}`);
  });
});

describe('parseCreateAlert', () => {
  const body = (overrides: Record<string, unknown> = {}) => ({
    symbol: 'AAPL',
    condition: price(),
    ...overrides,
  });

  it('una alerta válida: símbolo normalizado y nota recortada (o null)', () => {
    expect(parseCreateAlert(body({ symbol: ' aapl ', note: '  objetivo ' }))).toEqual({
      ok: true,
      value: { symbol: 'AAPL', condition: price(), note: 'objetivo' },
    });
    expect(parseCreateAlert(body())).toMatchObject({ ok: true, value: { note: null } });
    expect(parseCreateAlert(body({ note: '   ' }))).toMatchObject({
      ok: true,
      value: { note: null },
    });
  });

  it('la nota admite justo el máximo', () => {
    expect(parseCreateAlert(body({ note: 'x'.repeat(MAX_ALERT_NOTE) })).ok).toBe(true);
    expect(parseCreateAlert(body({ note: 'x'.repeat(MAX_ALERT_NOTE + 1) }))).toEqual({
      ok: false,
      errors: [`note admite como máximo ${MAX_ALERT_NOTE} caracteres`],
    });
    expect(parseCreateAlert(body({ note: null }))).toEqual({
      ok: false,
      errors: ['note debe ser un texto'],
    });
  });

  it.each([null, undefined, 'alerta', 5, []])('rechaza un cuerpo que es %j', (value) => {
    expect(parseCreateAlert(value)).toEqual({
      ok: false,
      errors: ['El cuerpo debe ser un objeto JSON con la alerta'],
    });
  });

  it.each([undefined, null, '', 5, 'A'.repeat(21), 'AA..PL', '../x'])(
    'rechaza el símbolo %j',
    (symbol) => {
      const result = parseCreateAlert(body({ symbol }));
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.errors[0]).toContain('symbol es obligatorio');
    },
  );

  it('rechaza un campo de más', () => {
    expect(parseCreateAlert(body({ status: 'paused' }))).toEqual({
      ok: false,
      errors: ['El campo "status" no es válido para crear una alerta'],
    });
  });

  it('reúne los errores del símbolo y de la condición', () => {
    const result = parseCreateAlert({ symbol: '', condition: { kind: 'x' } });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors).toHaveLength(2);
  });
});

describe('parseUpdateAlert', () => {
  it('status, condición y nota, por separado o juntos', () => {
    expect(parseUpdateAlert({ status: 'paused' })).toEqual({
      ok: true,
      value: { status: 'paused' },
    });
    expect(parseUpdateAlert({ status: 'active' })).toEqual({
      ok: true,
      value: { status: 'active' },
    });
    expect(parseUpdateAlert({ condition: rsi() })).toEqual({
      ok: true,
      value: { condition: rsi() },
    });
    expect(parseUpdateAlert({ status: 'active', condition: sma(), note: ' x ' })).toEqual({
      ok: true,
      value: { status: 'active', condition: sma(), note: 'x' },
    });
  });

  it('la nota: null (o vacía) la borra', () => {
    expect(parseUpdateAlert({ note: null })).toEqual({ ok: true, value: { note: null } });
    expect(parseUpdateAlert({ note: '  ' })).toEqual({ ok: true, value: { note: null } });
  });

  it('un cuerpo vacío o sin campos útiles se rechaza', () => {
    expect(parseUpdateAlert({})).toEqual({
      ok: false,
      errors: ['Indica al menos un campo para cambiar: status, condition o note'],
    });
    expect(parseUpdateAlert({ status: undefined })).toMatchObject({ ok: false });
  });

  it.each(['triggered', 'ACTIVE', null, 1, true])('rechaza el status %j', (status) => {
    expect(parseUpdateAlert({ status })).toEqual({
      ok: false,
      errors: ['status debe ser active o paused'],
    });
  });

  it('rechaza campos que no se pueden cambiar (el símbolo) y condiciones inválidas', () => {
    expect(parseUpdateAlert({ symbol: 'MSFT', status: 'paused' })).toEqual({
      ok: false,
      errors: ['El campo "symbol" no es válido para actualizar una alerta'],
    });
    expect(parseUpdateAlert({ condition: price({ threshold: '0' }) }).ok).toBe(false);
  });

  it.each([null, undefined, 'x', 5, []])('rechaza un cuerpo que es %j', (value) => {
    expect(parseUpdateAlert(value)).toEqual({
      ok: false,
      errors: ['El cuerpo debe ser un objeto JSON con los cambios'],
    });
  });
});
