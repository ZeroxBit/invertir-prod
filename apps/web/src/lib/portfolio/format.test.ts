import { describe, expect, it } from 'vitest';
import {
  NO_DATA,
  formatFractionPercent,
  formatIsoDate,
  formatLocalPrice,
  formatMoney,
  hasBase,
  missingReason,
  groupWarnings,
  listParts,
  warningMessage,
} from './format';

const NBSP = '\u00a0';

describe('formatMoney', () => {
  it('escribe el código de la divisa y el importe en es-MX', () => {
    expect(formatMoney(1234.5, 'USD')).toBe(`USD${NBSP}1,234.50`);
    expect(formatMoney(1234.5, 'MXN')).toBe(`MXN${NBSP}1,234.50`);
  });

  it('con signo: + para ganancias, - para pérdidas y nada para el cero', () => {
    expect(formatMoney(25, 'USD', { signed: true })).toBe(`+USD${NBSP}25.00`);
    expect(formatMoney(-25, 'USD', { signed: true })).toBe(`-USD${NBSP}25.00`);
    expect(formatMoney(0, 'USD', { signed: true })).toBe(`USD${NBSP}0.00`);
  });

  it('un redondeo a cero no deja "-USD 0.00"', () => {
    expect(formatMoney(-0.004, 'USD')).toBe(`USD${NBSP}0.00`);
    expect(formatMoney(-0.004, 'USD', { signed: true })).toBe(`USD${NBSP}0.00`);
  });

  it('un dato que falta es "Sin dato", nunca cero', () => {
    expect(formatMoney(null, 'USD')).toBe(NO_DATA);
    expect(formatMoney(undefined, 'USD')).toBe(NO_DATA);
    expect(formatMoney(Number.NaN, 'USD')).toBe(NO_DATA);
    expect(formatMoney(Number.POSITIVE_INFINITY, 'USD')).toBe(NO_DATA);
  });
});

describe('formatLocalPrice', () => {
  it('escribe el precio en la divisa del instrumento', () => {
    expect(formatLocalPrice(180, 'USD')).toBe(`USD${NBSP}180.00`);
  });

  it('GBX se escribe como peniques', () => {
    expect(formatLocalPrice(61531.5, 'GBX')).toBe(`61,531.50${NBSP}GBX`);
  });

  it('un dato que falta es "Sin dato"', () => {
    expect(formatLocalPrice(null, 'USD')).toBe(NO_DATA);
  });
});

describe('formatFractionPercent', () => {
  it('convierte una fracción en porcentaje', () => {
    expect(formatFractionPercent(0.1234)).toBe('12.34%');
    expect(formatFractionPercent(1)).toBe('100.00%');
    expect(formatFractionPercent(0.6, { decimals: 1 })).toBe('60.0%');
  });

  it('con signo', () => {
    expect(formatFractionPercent(0.2, { signed: true })).toBe('+20.00%');
    expect(formatFractionPercent(-0.0488, { signed: true })).toBe('-4.88%');
    expect(formatFractionPercent(0, { signed: true })).toBe('0.00%');
  });

  it('un redondeo a cero no lleva signo', () => {
    expect(formatFractionPercent(-0.00001, { signed: true })).toBe('0.00%');
  });

  it('null es "Sin dato"', () => {
    expect(formatFractionPercent(null)).toBe(NO_DATA);
    expect(formatFractionPercent(undefined, { signed: true })).toBe(NO_DATA);
  });
});

describe('hasBase', () => {
  it('es cierto solo si hay importe en la divisa base', () => {
    expect(hasBase({ local: 1, base: 2 })).toBe(true);
    expect(hasBase({ local: 1, base: 0 })).toBe(true);
    expect(hasBase({ local: 1, base: null })).toBe(false);
    expect(hasBase(null)).toBe(false);
  });
});

describe('groupWarnings', () => {
  it('un grupo por tipo, en orden fijo, con un nombre por símbolo', () => {
    const groups = groupWarnings([
      { code: 'missing_history', symbol: 'SAP' },
      { code: 'missing_price', symbol: 'AAPL' },
      { code: 'missing_price', symbol: 'CSPX.L' },
      { code: 'missing_price', symbol: 'AAPL' },
    ]);

    expect(groups.map((group) => [group.code, group.items])).toEqual([
      ['missing_price', ['AAPL', 'CSPX.L']],
      ['missing_history', ['SAP']],
    ]);
    expect(groups[0]?.title).toBe('Sin cotización');
  });

  it('la consecuencia va en singular con un símbolo y en plural con varios', () => {
    const one = groupWarnings([{ code: 'missing_fx_rate', symbol: 'EUR/USD' }])[0];
    const many = groupWarnings([
      { code: 'missing_fx_rate', symbol: 'EUR/USD' },
      { code: 'missing_fx_rate', symbol: 'GBP/USD' },
    ])[0];
    expect(one?.consequence).toBe(`Lo que depende de él aparece como «${NO_DATA}».`);
    expect(many?.consequence).toBe(`Lo que depende de ellos aparece como «${NO_DATA}».`);
  });

  it('las fechas del mismo símbolo se juntan, ordenadas y sin repetir', () => {
    const [group] = groupWarnings([
      { code: 'missing_fx_rate', symbol: 'EUR/USD', date: '2026-12-05' },
      { code: 'missing_fx_rate', symbol: 'EUR/USD', date: '2026-12-01' },
      { code: 'missing_fx_rate', symbol: 'EUR/USD', date: '2026-12-05' },
      { code: 'missing_fx_rate', symbol: 'GBP/USD', date: '2026-12-02' },
    ]);
    expect(group?.items).toEqual([
      'EUR/USD del 1 dic 2026 y del 5 dic 2026',
      'GBP/USD del 2 dic 2026',
    ]);
  });

  it('sin avisos no hay grupos', () => {
    expect(groupWarnings([])).toEqual([]);
  });
});

describe('listParts', () => {
  it('une con comas y "y", marcando qué partes son nombres', () => {
    expect(
      listParts(['A', 'B', 'C'])
        .map((part) => part.text)
        .join(''),
    ).toBe('A, B y C');
    expect(
      listParts(['A', 'B', 'C'])
        .filter((part) => part.item)
        .map((part) => part.text),
    ).toEqual(['A', 'B', 'C']);
    expect(
      listParts(['A'])
        .map((part) => part.text)
        .join(''),
    ).toBe('A');
    expect(listParts([])).toEqual([]);
  });
});

describe('avisos', () => {
  it('explican en lenguaje llano qué falta', () => {
    expect(warningMessage({ code: 'missing_price', symbol: 'SAP' })).toContain(
      'Sin cotización de SAP',
    );
    const fx = warningMessage({ code: 'missing_fx_rate', symbol: 'EUR/USD', date: '2026-12-05' });
    expect(fx).toContain('Falta el tipo de cambio EUR/USD');
    expect(fx).toContain('5 dic 2026');
    expect(fx).toContain(NO_DATA);
    expect(warningMessage({ code: 'missing_history', symbol: 'SAP' })).toContain(
      'Faltan precios diarios de SAP',
    );
  });

  it('missingReason usa el primer aviso o una frase general', () => {
    expect(missingReason([{ code: 'missing_price', symbol: 'SAP' }])).toContain('SAP');
    expect(missingReason([])).toContain('Falta un dato');
  });
});

describe('formatIsoDate', () => {
  it('escribe día, mes corto y año', () => {
    expect(formatIsoDate('2026-12-07')).toBe('7 dic 2026');
    expect(formatIsoDate('2026-01-15')).toBe('15 ene 2026');
  });

  it('una fecha rara se devuelve tal cual', () => {
    expect(formatIsoDate('no-es-fecha')).toBe('no-es-fecha');
  });
});
