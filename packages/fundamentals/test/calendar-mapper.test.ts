import { describe, expect, it } from 'vitest';

import {
  FINNHUB_CALENDAR_MAX_ROWS,
  mapCalendarEvent,
  mapEarningsCalendar,
  type FinnhubCalendarEvent,
} from '../src';

const RANGE = { from: '2026-12-07', to: '2026-12-13' };

/** Fila con la forma de la respuesta real de Finnhub; los tests sobrescriben campos. */
function raw(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    date: '2026-12-09',
    epsActual: null,
    epsEstimate: 1.64,
    hour: 'amc',
    quarter: 2,
    revenueActual: null,
    revenueEstimate: 76_000_000_000,
    symbol: 'ZORX',
    year: 2027,
    ...overrides,
  };
}

/** El evento de una fila; falla si se descarta. */
function mapped(overrides: Record<string, unknown> = {}, range = RANGE): FinnhubCalendarEvent {
  const event = mapCalendarEvent(raw(overrides), range);
  if (event === undefined) throw new Error('la fila se descartó');
  return event;
}

describe('mapCalendarEvent: una fila válida', () => {
  it('convierte los campos de la respuesta real', () => {
    expect(mapCalendarEvent(raw(), RANGE)).toEqual<FinnhubCalendarEvent>({
      symbol: 'ZORX',
      date: '2026-12-09',
      hour: 'amc',
      fiscalYear: 2027,
      fiscalQuarter: 2,
      epsEstimate: 1.64,
      epsActual: null,
      revenueEstimate: 76_000_000_000,
      revenueActual: null,
    });
  });

  it('con datos reales y todos los campos', () => {
    expect(
      mapCalendarEvent(raw({ epsActual: 1.7, revenueActual: 77_100_000_000 }), RANGE),
    ).toMatchObject({ epsActual: 1.7, revenueActual: 77_100_000_000 });
  });

  it('no deja pasar campos de más', () => {
    expect(Object.keys(mapped({ extra: 1, id: 7 })).sort()).toEqual([
      'date',
      'epsActual',
      'epsEstimate',
      'fiscalQuarter',
      'fiscalYear',
      'hour',
      'revenueActual',
      'revenueEstimate',
      'symbol',
    ]);
  });
});

describe('mapCalendarEvent: símbolo', () => {
  it('lo normaliza: mayúsculas y sin espacios', () => {
    expect(mapped({ symbol: ' zorx ' }).symbol).toBe('ZORX');
    expect(mapped({ symbol: 'bf.b' }).symbol).toBe('BF.B');
    expect(mapped({ symbol: 'BF-B' }).symbol).toBe('BF-B');
    expect(mapped({ symbol: 'Z O R X' }).symbol).toBe('ZORX');
  });

  it.each([
    ['vacío', ''],
    ['solo espacios', '   '],
    ['no es texto', 5],
    ['null', null],
    ['no hay', undefined],
    ['objeto', {}],
    ['signo no permitido', 'ZO$RX'],
    ['con un punto y coma', 'ZORX;DROP'],
    ['ruta relativa', '../x'],
    ['dos puntos seguidos', 'ZO..RX'],
    ['empieza por punto', '.ZORX'],
    ['empieza por guion', '-ZORX'],
    ['más de 20 caracteres', 'Z'.repeat(21)],
    ['con comillas', '"ZORX"'],
    ['con salto de línea y signo', 'ZORX\n%'],
  ])('se descarta: %s', (_name, symbol) => {
    expect(mapCalendarEvent(raw({ symbol }), RANGE)).toBeUndefined();
  });

  it('20 caracteres sí caben', () => {
    expect(mapped({ symbol: 'Z'.repeat(20) }).symbol).toBe('Z'.repeat(20));
  });
});

describe('mapCalendarEvent: fecha', () => {
  it('el rango es inclusivo en los dos extremos', () => {
    expect(mapped({ date: '2026-12-07' }).date).toBe('2026-12-07');
    expect(mapped({ date: '2026-12-13' }).date).toBe('2026-12-13');
    expect(mapCalendarEvent(raw({ date: '2026-12-06' }), RANGE)).toBeUndefined();
    expect(mapCalendarEvent(raw({ date: '2026-12-14' }), RANGE)).toBeUndefined();
    expect(mapCalendarEvent(raw({ date: '2025-12-09' }), RANGE)).toBeUndefined();
    expect(mapCalendarEvent(raw({ date: '2027-12-09' }), RANGE)).toBeUndefined();
  });

  it('un rango de un solo día', () => {
    const day = { from: '2026-12-09', to: '2026-12-09' };
    expect(mapped({ date: '2026-12-09' }, day).date).toBe('2026-12-09');
    expect(mapCalendarEvent(raw({ date: '2026-12-10' }), day)).toBeUndefined();
    expect(mapCalendarEvent(raw({ date: '2026-12-08' }), day)).toBeUndefined();
  });

  it('el rango cruza el fin de mes y de año', () => {
    const range = { from: '2026-12-28', to: '2027-01-03' };
    expect(mapped({ date: '2026-12-31' }, range).date).toBe('2026-12-31');
    expect(mapped({ date: '2027-01-01' }, range).date).toBe('2027-01-01');
    expect(mapCalendarEvent(raw({ date: '2027-01-04' }), range)).toBeUndefined();
  });

  it.each([
    ['no hay', undefined],
    ['null', null],
    ['vacía', ''],
    ['número', 20_261_209],
    ['formato de EE.UU.', '12/09/2026'],
    ['sin ceros', '2026-12-9'],
    ['con hora', '2026-12-09T00:00:00Z'],
    ['con hora y espacio', '2026-12-09 10:00'],
    ['con basura detrás', '2026-12-09x'],
    ['año de dos cifras', '26-12-09'],
    ['mes 13', '2026-13-09'],
    ['mes 0', '2026-00-09'],
    ['día 0', '2026-12-00'],
    ['día 32', '2026-12-32'],
    ['30 de febrero', '2026-02-30'],
    ['29 de febrero sin año bisiesto', '2027-02-29'],
    ['31 de abril', '2026-04-31'],
    ['con letras', 'abcd-ef-gh'],
    ['objeto', {}],
    ['objeto Date', new Date('2026-12-09T00:00:00Z')],
  ])('se descarta: %s', (_name, date) => {
    const range = { from: '2000-01-01', to: '2100-12-31' };
    expect(mapCalendarEvent(raw({ date }), range)).toBeUndefined();
  });

  it('los 29 de febrero de años bisiestos sí existen (con las reglas de 100 y 400)', () => {
    const range = { from: '1999-01-01', to: '2101-12-31' };
    expect(mapped({ date: '2028-02-29' }, range).date).toBe('2028-02-29');
    expect(mapped({ date: '2000-02-29' }, range).date).toBe('2000-02-29');
    expect(mapCalendarEvent(raw({ date: '2100-02-29' }), range)).toBeUndefined();
    expect(mapCalendarEvent(raw({ date: '2026-02-29' }), range)).toBeUndefined();
    expect(mapped({ date: '2026-02-28' }, range).date).toBe('2026-02-28');
  });

  it('acepta espacios alrededor y devuelve la fecha sin ellos', () => {
    expect(mapped({ date: ' 2026-12-09 ' }).date).toBe('2026-12-09');
  });
});

describe('mapCalendarEvent: hora', () => {
  it.each([
    ['bmo', 'bmo'],
    ['amc', 'amc'],
    ['dmh', 'dmh'],
    ['BMO', 'bmo'],
    [' Amc ', 'amc'],
    ['DMH\n', 'dmh'],
  ])('%j -> %s', (hour, expected) => {
    expect(mapped({ hour }).hour).toBe(expected);
  });

  it.each([
    ['vacía', ''],
    ['solo espacios', '  '],
    ['otra cosa', 'premarket'],
    ['parecida', 'bmo2'],
    ['partida', 'b mo'],
    ['número', 1],
    ['null', null],
    ['no hay', undefined],
    ['objeto', {}],
    ['lista', ['bmo']],
  ])('queda null: %s', (_name, hour) => {
    expect(mapped({ hour }).hour).toBeNull();
  });
});

describe('mapCalendarEvent: trimestre y año fiscales', () => {
  it.each([1, 2, 3, 4, '3', ' 2 ', 4.0])('trimestre %j es válido', (quarter) => {
    expect(mapped({ quarter }).fiscalQuarter).toBe(Number(quarter));
  });

  it.each([0, 5, -1, 2.5, '2.5', 'Q2', '', null, undefined, Number.NaN, 1e9, true, {}, '0x2'])(
    'trimestre %j queda null',
    (quarter) => {
      expect(mapped({ quarter }).fiscalQuarter).toBeNull();
    },
  );

  it.each([1990, 2026, 2027, 2100, '2027', ' 2026 ', 2027.0])('año %j es válido', (year) => {
    expect(mapped({ year }).fiscalYear).toBe(Number(year));
  });

  it.each([1989, 2101, 0, 27, -2026, 2026.5, '2026.5', 'FY2026', '', null, undefined, Number.NaN])(
    'año %j queda null',
    (year) => {
      expect(mapped({ year }).fiscalYear).toBeNull();
    },
  );

  it('un trimestre o año inválido no descarta la fila', () => {
    expect(mapped({ quarter: 9, year: 12 })).toMatchObject({
      symbol: 'ZORX',
      fiscalQuarter: null,
      fiscalYear: null,
    });
  });
});

describe('mapCalendarEvent: números', () => {
  const fields = ['epsEstimate', 'epsActual', 'revenueEstimate', 'revenueActual'] as const;

  it.each(fields)('%s: números finitos, también como texto numérico', (field) => {
    expect(mapped({ [field]: 1.25 })[field]).toBe(1.25);
    expect(mapped({ [field]: '1.25' })[field]).toBe(1.25);
    expect(mapped({ [field]: ' 7.6e10 ' })[field]).toBe(76_000_000_000);
    expect(mapped({ [field]: '+3' })[field]).toBe(3);
    expect(mapped({ [field]: '.5' })[field]).toBe(0.5);
    expect(mapped({ [field]: '5.' })[field]).toBe(5);
    expect(mapped({ [field]: 0 })[field]).toBe(0);
    expect(mapped({ [field]: '0' })[field]).toBe(0);
    expect(Object.is(mapped({ [field]: -0 })[field], 0)).toBe(true);
    expect(Object.is(mapped({ [field]: '-0' })[field], 0)).toBe(true);
  });

  it.each(fields)('%s: lo que no es un número finito es null', (field) => {
    for (const value of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      'NaN',
      'Infinity',
      '-Infinity',
      '',
      '   ',
      'abc',
      '1,5',
      '1 000',
      '0x10',
      '1e',
      '--1',
      '1.2.3',
      '1e999', // se desborda a Infinity
      '9'.repeat(60),
      null,
      undefined,
      true,
      false,
      {},
      [],
      [1],
      1n,
    ]) {
      expect(mapped({ [field]: value })[field], String(value)).toBeNull();
    }
  });

  it('el BPA puede ser negativo (pérdidas)', () => {
    expect(mapped({ epsEstimate: -0.35, epsActual: '-0.5' })).toMatchObject({
      epsEstimate: -0.35,
      epsActual: -0.5,
    });
  });

  it('un ingreso negativo es null (estimado y real), el cero se conserva', () => {
    expect(mapped({ revenueEstimate: -1, revenueActual: '-5e6' })).toMatchObject({
      revenueEstimate: null,
      revenueActual: null,
    });
    expect(mapped({ revenueEstimate: 0, revenueActual: 0 })).toMatchObject({
      revenueEstimate: 0,
      revenueActual: 0,
    });
  });

  it('un número inválido no descarta la fila', () => {
    expect(mapped({ epsEstimate: 'x', revenueEstimate: -3 })).toMatchObject({
      symbol: 'ZORX',
      epsEstimate: null,
      revenueEstimate: null,
    });
  });

  it('ingresos de hasta 7.6e10 llegan sin pérdida', () => {
    expect(mapped({ revenueEstimate: 76_000_000_000 }).revenueEstimate).toBe(76_000_000_000);
  });
});

describe('mapEarningsCalendar: filas que no son objetos', () => {
  it('se descartan sin lanzar, pero cuentan como recibidas', () => {
    const rows: unknown[] = [null, undefined, 5, 'texto', [], true, raw()];
    expect(() => mapEarningsCalendar(rows, RANGE)).not.toThrow();
    const result = mapEarningsCalendar(rows, RANGE);
    expect(result.events.map((e) => e.symbol)).toEqual(['ZORX']);
    expect(result.received).toBe(7);
  });
});

describe('mapEarningsCalendar: duplicados por (símbolo, día)', () => {
  const only = (rows: unknown[]) => mapEarningsCalendar(rows, RANGE).events;

  it('una fila idéntica dos veces el mismo día (PPIH) da una', () => {
    const row = raw({ symbol: 'ZPPI', epsEstimate: 0.1, revenueEstimate: 21_000_000, hour: '' });
    expect(only([row, { ...row }])).toHaveLength(1);
  });

  it('el mismo día con Q2 2027 y Q2 2026 (MSS): gana el año mayor si hay los mismos datos', () => {
    const q2y27 = raw({ symbol: 'ZMSS', year: 2027, quarter: 2 });
    const q2y26 = raw({ symbol: 'ZMSS', year: 2026, quarter: 2 });
    expect(only([q2y26, q2y27]).map((e) => e.fiscalYear)).toEqual([2027]);
    expect(only([q2y27, q2y26]).map((e) => e.fiscalYear)).toEqual([2027]);
  });

  it('en dos días seguidos con distinto año (REX) son dos eventos', () => {
    const events = only([
      raw({ symbol: 'ZREX', date: '2026-12-10', year: 2026 }),
      raw({ symbol: 'ZREX', date: '2026-12-11', year: 2027 }),
    ]);
    expect(events.map((e) => [e.date, e.fiscalYear])).toEqual([
      ['2026-12-10', 2026],
      ['2026-12-11', 2027],
    ]);
  });

  it('gana la fila con más datos: cada real vale 2 y cada estimado 1', () => {
    const none = { epsEstimate: null, epsActual: null, revenueEstimate: null, revenueActual: null };
    const withEstimates = raw({ ...none, epsEstimate: 1, revenueEstimate: 5, year: 2030 }); // 2
    const oneActual = raw({ ...none, epsActual: 1, year: 2026 }); // 2: empata (y pierde por año)
    const actualAndEstimate = raw({ ...none, epsActual: 1, epsEstimate: 1, year: 2020 }); // 3
    const twoActuals = raw({ ...none, epsActual: 1, revenueActual: 5, year: 2020 }); // 4
    const everything = raw({
      epsActual: 1,
      epsEstimate: 1,
      revenueActual: 5,
      revenueEstimate: 5,
      year: 2020,
    }); // 6

    // Un real (2) frente a dos estimados (2): empate de datos, gana el año mayor.
    expect(only([oneActual, withEstimates])[0]?.fiscalYear).toBe(2030);
    expect(only([withEstimates, oneActual])[0]?.fiscalYear).toBe(2030);
    // Un real y un estimado (3) ganan a dos estimados (2) aunque el año sea menor.
    expect(only([withEstimates, actualAndEstimate])[0]?.fiscalYear).toBe(2020);
    expect(only([actualAndEstimate, withEstimates])[0]?.fiscalYear).toBe(2020);
    // Dos reales (4) ganan a un real y un estimado (3).
    expect(only([actualAndEstimate, twoActuals])[0]).toMatchObject({
      epsActual: 1,
      revenueActual: 5,
      epsEstimate: null,
    });
    expect(only([twoActuals, actualAndEstimate])[0]).toMatchObject({ revenueActual: 5 });
    // Todo (6) gana a todo lo demás, en cualquier orden.
    for (const order of [
      [everything, twoActuals, withEstimates],
      [withEstimates, twoActuals, everything],
      [twoActuals, everything, oneActual],
    ]) {
      const [event] = only(order);
      expect(event).toMatchObject({ revenueEstimate: 5, revenueActual: 5, epsEstimate: 1 });
    }
  });

  it('el dato real pesa más que dos estimados juntos', () => {
    const onlyEstimates = raw({ epsEstimate: 1, revenueEstimate: 1, epsActual: null, year: 2030 });
    const realEps = raw({ epsEstimate: null, revenueEstimate: null, epsActual: 1, year: 2026 });
    // 2 frente a 2: empatan y gana el año mayor; con un estimado más, el real gana.
    expect(only([realEps, onlyEstimates])[0]?.fiscalYear).toBe(2030);
    const realPlus = raw({ epsEstimate: 1, revenueEstimate: null, epsActual: 1, year: 2026 });
    expect(only([onlyEstimates, realPlus])[0]?.fiscalYear).toBe(2026);
  });

  it('a igualdad de datos gana el (año, trimestre) mayor: primero el año, luego el trimestre', () => {
    const rows = [
      raw({ year: 2026, quarter: 4 }),
      raw({ year: 2027, quarter: 1 }),
      raw({ year: 2026, quarter: 3 }),
    ];
    expect(only(rows)[0]).toMatchObject({ fiscalYear: 2027, fiscalQuarter: 1 });
    expect(
      only([raw({ year: 2027, quarter: 1 }), raw({ year: 2027, quarter: 3 })])[0]?.fiscalQuarter,
    ).toBe(3);
    expect(
      only([raw({ year: 2027, quarter: 3 }), raw({ year: 2027, quarter: 1 })])[0]?.fiscalQuarter,
    ).toBe(3);
  });

  it('un año o trimestre que falta pierde frente a uno que existe', () => {
    expect(only([raw({ year: null }), raw({ year: 2026 })])[0]?.fiscalYear).toBe(2026);
    expect(only([raw({ year: 2026 }), raw({ year: null })])[0]?.fiscalYear).toBe(2026);
    expect(only([raw({ quarter: null }), raw({ quarter: 1 })])[0]?.fiscalQuarter).toBe(1);
    expect(only([raw({ quarter: 1 }), raw({ quarter: null })])[0]?.fiscalQuarter).toBe(1);
  });

  it('a igualdad de todo gana la primera', () => {
    const first = raw({ hour: 'bmo', epsEstimate: 1, revenueEstimate: 2 });
    const second = raw({ hour: 'amc', epsEstimate: 3, revenueEstimate: 4 });
    expect(only([first, second])[0]).toMatchObject({ hour: 'bmo', epsEstimate: 1 });
    expect(only([second, first])[0]).toMatchObject({ hour: 'amc', epsEstimate: 3 });
  });

  it('el símbolo se compara ya normalizado y los de distinto símbolo o día no se mezclan', () => {
    expect(only([raw({ symbol: 'zorx' }), raw({ symbol: ' ZORX ' })])).toHaveLength(1);
    expect(only([raw({ symbol: 'ZORX' }), raw({ symbol: 'ZORY' })])).toHaveLength(2);
    expect(only([raw({ date: '2026-12-09' }), raw({ date: '2026-12-10' })])).toHaveLength(2);
  });

  it('una fila descartada no compite con las válidas', () => {
    const rich = raw({ date: '2026-12-30', epsActual: 1, revenueActual: 1 }); // fuera de rango
    const poor = raw({ epsEstimate: null, revenueEstimate: null });
    expect(only([rich, poor])).toHaveLength(1);
    expect(only([rich, poor])[0]?.date).toBe('2026-12-09');
  });
});

describe('mapEarningsCalendar: orden y tope', () => {
  it('fecha ascendente y luego símbolo, sea cual sea el orden de entrada', () => {
    const rows = [
      raw({ symbol: 'ZB', date: '2026-12-10' }),
      raw({ symbol: 'ZC', date: '2026-12-08' }),
      raw({ symbol: 'ZA', date: '2026-12-10' }),
      raw({ symbol: 'ZZ', date: '2026-12-07' }),
      raw({ symbol: 'ZA', date: '2026-12-08' }),
      raw({ symbol: 'A.B', date: '2026-12-08' }),
      raw({ symbol: 'A-B', date: '2026-12-08' }),
    ];
    const expected = [
      ['2026-12-07', 'ZZ'],
      ['2026-12-08', 'A-B'],
      ['2026-12-08', 'A.B'],
      ['2026-12-08', 'ZA'],
      ['2026-12-08', 'ZC'],
      ['2026-12-10', 'ZA'],
      ['2026-12-10', 'ZB'],
    ];
    for (const input of [rows, [...rows].reverse(), [...rows.slice(3), ...rows.slice(0, 3)]]) {
      expect(mapEarningsCalendar(input, RANGE).events.map((e) => [e.date, e.symbol])).toEqual(
        expected,
      );
    }
  });

  it('no modifica la entrada', () => {
    const rows = [raw({ symbol: 'zb' }), raw({ symbol: 'za', date: '2026-12-08' })];
    const copy = structuredClone(rows);
    mapEarningsCalendar(rows, RANGE);
    expect(rows).toEqual(copy);
  });

  it('una lista vacía: sin eventos, 0 recibidas, sin tope', () => {
    expect(mapEarningsCalendar([], RANGE)).toEqual({ events: [], received: 0, truncated: false });
  });

  it('el tope de Finnhub es 1 500 filas', () => {
    expect(FINNHUB_CALENDAR_MAX_ROWS).toBe(1500);
  });

  it('truncated: con 1 499 filas no, con 1 500 y 1 501 sí; received cuenta las crudas', () => {
    const rows = (count: number) =>
      Array.from({ length: count }, (_, i) => raw({ symbol: `Z${i}` }));
    for (const [count, truncated] of [
      [0, false],
      [1, false],
      [1499, false],
      [1500, true],
      [1501, true],
      [3000, true],
    ] as const) {
      const result = mapEarningsCalendar(rows(count), RANGE);
      expect(result.received, String(count)).toBe(count);
      expect(result.truncated, String(count)).toBe(truncated);
      expect(result.events).toHaveLength(count);
    }
  });

  it('el tope se mira sobre las filas crudas, no sobre las que quedan', () => {
    // 1 500 filas, pero solo 10 símbolos distintos y las demás son duplicados o inválidas.
    const rows = Array.from({ length: 1500 }, (_, i) =>
      i % 3 === 0 ? raw({ symbol: '!' }) : raw({ symbol: `Z${i % 10}` }),
    );
    const result = mapEarningsCalendar(rows, RANGE);
    expect(result.received).toBe(1500);
    expect(result.truncated).toBe(true);
    expect(result.events.length).toBeLessThanOrEqual(10);
  });
});
