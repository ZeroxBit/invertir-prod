import { describe, expect, it } from 'vitest';

import {
  CALENDAR_STATUSES,
  EARNINGS_CALENDAR_FUTURE_DAYS,
  EARNINGS_CALENDAR_MAX_RANGE_DAYS,
  EARNINGS_CALENDAR_PAST_DAYS,
  EARNINGS_CALENDAR_REFRESH_MINUTES,
  EARNINGS_CALENDAR_RETENTION_DAYS,
  EARNINGS_HOURS,
  addCalendarDays,
  compareEarningsItems,
  earningsSurprise,
  isCalendarDate,
  weekStart,
  type EarningsCalendarItem,
  type EarningsCalendarResponse,
  type EarningsSortKey,
} from './calendar';

describe('constantes del calendario de resultados', () => {
  it('las horas van en orden de la sesión: antes de la apertura, durante y tras el cierre', () => {
    expect(EARNINGS_HOURS).toEqual(['bmo', 'dmh', 'amc']);
  });

  it('define los estados de la descarga, en el orden del ciclo de vida', () => {
    expect(CALENDAR_STATUSES).toEqual(['pending', 'loading', 'ready', 'unavailable', 'error']);
  });

  it('los valores son los del plan', () => {
    expect(EARNINGS_CALENDAR_PAST_DAYS).toBe(21);
    expect(EARNINGS_CALENDAR_FUTURE_DAYS).toBe(91);
    expect(EARNINGS_CALENDAR_RETENTION_DAYS).toBe(90);
    expect(EARNINGS_CALENDAR_REFRESH_MINUTES).toBe(60);
    expect(EARNINGS_CALENDAR_MAX_RANGE_DAYS).toBe(31);
  });

  it('son enteros positivos y la retención cubre la ventana que se descarga hacia atrás', () => {
    for (const value of [
      EARNINGS_CALENDAR_PAST_DAYS,
      EARNINGS_CALENDAR_FUTURE_DAYS,
      EARNINGS_CALENDAR_RETENTION_DAYS,
      EARNINGS_CALENDAR_REFRESH_MINUTES,
      EARNINGS_CALENDAR_MAX_RANGE_DAYS,
    ]) {
      expect(Number.isInteger(value)).toBe(true);
      expect(value).toBeGreaterThan(0);
    }
    expect(EARNINGS_CALENDAR_RETENTION_DAYS).toBeGreaterThanOrEqual(EARNINGS_CALENDAR_PAST_DAYS);
  });

  it('el rango máximo permite pedir una semana y un mes completos', () => {
    expect(EARNINGS_CALENDAR_MAX_RANGE_DAYS).toBeGreaterThanOrEqual(7);
    expect(EARNINGS_CALENDAR_MAX_RANGE_DAYS).toBeGreaterThanOrEqual(31);
  });
});

describe('earningsSurprise', () => {
  it('es la fracción (real − estimado) / |estimado|', () => {
    expect(earningsSurprise(1.1, 1)).toBeCloseTo(0.1, 12);
    expect(earningsSurprise(0.9, 1)).toBeCloseTo(-0.1, 12);
    expect(earningsSurprise(3, 2)).toBeCloseTo(0.5, 12);
    expect(earningsSurprise(2, 2)).toBe(0);
    expect(earningsSurprise(0, 1)).toBe(-1);
  });

  it('con un estimado negativo, perder menos es una sorpresa positiva', () => {
    expect(earningsSurprise(-0.5, -1)).toBeCloseTo(0.5, 12);
    expect(earningsSurprise(-1.5, -1)).toBeCloseTo(-0.5, 12);
    expect(earningsSurprise(-3, -2)).toBeCloseTo(-0.5, 12);
    expect(earningsSurprise(0.5, -1)).toBeCloseTo(1.5, 12);
    expect(earningsSurprise(-1, -1)).toBe(0);
  });

  it('con un estimado de cero no hay sorpresa', () => {
    expect(earningsSurprise(1, 0)).toBeNull();
    expect(earningsSurprise(0, 0)).toBeNull();
    expect(earningsSurprise(-1, 0)).toBeNull();
    expect(earningsSurprise(1, -0)).toBeNull();
  });

  it('el real puede ser cero', () => {
    expect(earningsSurprise(0, 2)).toBe(-1);
    expect(earningsSurprise(0, -2)).toBe(1);
  });

  it('si falta alguno, no hay sorpresa', () => {
    expect(earningsSurprise(null, 1)).toBeNull();
    expect(earningsSurprise(1, null)).toBeNull();
    expect(earningsSurprise(null, null)).toBeNull();
    expect(earningsSurprise(undefined, 1)).toBeNull();
    expect(earningsSurprise(1, undefined)).toBeNull();
  });

  it('si algún valor no es finito, o el resultado se desborda, no hay sorpresa', () => {
    expect(earningsSurprise(Number.NaN, 1)).toBeNull();
    expect(earningsSurprise(1, Number.NaN)).toBeNull();
    expect(earningsSurprise(Number.POSITIVE_INFINITY, 1)).toBeNull();
    expect(earningsSurprise(1, Number.NEGATIVE_INFINITY)).toBeNull();
    expect(earningsSurprise(1e308, -1e308)).toBeNull();
  });

  it('con importes de ingresos (miles de millones) funciona igual', () => {
    expect(earningsSurprise(95_359_000_000, 94_000_000_000)).toBeCloseTo(0.01445, 4);
  });
});

describe('compareEarningsItems', () => {
  const row = (
    symbol: string,
    date = '2026-12-09',
    hour: EarningsSortKey['hour'] = null,
    revenueEstimate: number | null = null,
  ): EarningsSortKey => ({ symbol, date, hour, revenueEstimate });

  const order = (items: EarningsSortKey[]) =>
    [...items].sort(compareEarningsItems).map((item) => item.symbol);

  it('ordena por fecha primero, aunque la hora o los ingresos digan otra cosa', () => {
    const items = [
      row('LATE', '2026-12-10', 'bmo', 9e12),
      row('EARLY', '2026-12-09', 'amc', 1),
      row('YEAR', '2027-01-02', 'bmo', 9e12),
    ];
    expect(order(items)).toEqual(['EARLY', 'LATE', 'YEAR']);
  });

  it('dentro de un día, por la hora de la sesión y sin hora al final', () => {
    const items = [
      row('NONE', undefined, null, 1e12),
      row('AMC', undefined, 'amc', 1e12),
      row('DMH', undefined, 'dmh', 1e12),
      row('BMO', undefined, 'bmo', 1e12),
    ];
    expect(order(items)).toEqual(['BMO', 'DMH', 'AMC', 'NONE']);
  });

  it('con la misma hora, por ingresos estimados de mayor a menor y sin estimación al final', () => {
    const items = [
      row('SMALL', undefined, 'bmo', 1e6),
      row('NONE', undefined, 'bmo', null),
      row('BIG', undefined, 'bmo', 9e10),
      row('ZERO', undefined, 'bmo', 0),
      row('MID', undefined, 'bmo', 5e8),
    ];
    expect(order(items)).toEqual(['BIG', 'MID', 'SMALL', 'ZERO', 'NONE']);
  });

  it('con todo igual, por símbolo', () => {
    const items = [
      row('MSFT', undefined, 'amc', 5),
      row('AAPL', undefined, 'amc', 5),
      row('NVDA', undefined, 'amc', 5),
    ];
    expect(order(items)).toEqual(['AAPL', 'MSFT', 'NVDA']);
    expect(order([row('B'), row('A'), row('C')])).toEqual(['A', 'B', 'C']);
  });

  it('un ingreso que no es un número finito cuenta como sin estimación', () => {
    const items = [
      row('NAN', undefined, 'bmo', Number.NaN),
      row('REAL', undefined, 'bmo', 10),
      row('INF', undefined, 'bmo', Number.POSITIVE_INFINITY),
    ];
    expect(order(items)).toEqual(['REAL', 'INF', 'NAN']);
  });

  it('devuelve 0 con filas idénticas y es antisimétrico', () => {
    const a = row('AAPL', '2026-12-09', 'amc', 5);
    expect(compareEarningsItems(a, { ...a })).toBe(0);
    const b = row('MSFT', '2026-12-09', 'bmo', 7);
    expect(Math.sign(compareEarningsItems(a, b))).toBe(-Math.sign(compareEarningsItems(b, a)));
  });

  it('el resultado no depende del orden de entrada', () => {
    const items = [
      row('A', '2026-12-09', 'bmo', 3),
      row('B', '2026-12-09', 'bmo', 3),
      row('C', '2026-12-09', 'bmo', null),
      row('D', '2026-12-09', 'dmh', 9),
      row('E', '2026-12-09', null, 9),
      row('F', '2026-12-10', 'bmo', 9),
    ];
    const expected = ['A', 'B', 'C', 'D', 'E', 'F'];
    let seed = 7;
    for (let i = 0; i < 25; i++) {
      const shuffled = [...items];
      for (let j = shuffled.length - 1; j > 0; j--) {
        seed = (seed * 1103515245 + 12345) % 2147483648;
        const k = seed % (j + 1);
        [shuffled[j], shuffled[k]] = [shuffled[k]!, shuffled[j]!];
      }
      expect(order(shuffled)).toEqual(expected);
    }
  });

  it('sirve con las filas completas del calendario', () => {
    const full = (symbol: string, hour: EarningsCalendarItem['hour']): EarningsCalendarItem => ({
      symbol,
      date: '2026-12-09',
      hour,
      fiscalYear: 2026,
      fiscalQuarter: 4,
      epsEstimate: null,
      epsActual: null,
      revenueEstimate: null,
      revenueActual: null,
      instrument: null,
      mine: false,
    });
    const sorted = [full('B', 'amc'), full('A', 'bmo')].sort(compareEarningsItems);
    expect(sorted.map((item) => item.symbol)).toEqual(['A', 'B']);
  });
});

describe('isCalendarDate', () => {
  it.each([
    '2026-12-09',
    '2026-01-01',
    '2026-12-31',
    '2024-02-29',
    '2000-02-29',
    '0001-01-01',
    '9999-12-31',
  ])('acepta %s', (date) => {
    expect(isCalendarDate(date)).toBe(true);
  });

  it.each([
    '2026-02-30',
    '2026-02-29',
    '2025-02-29',
    '2100-02-29',
    '1900-02-29',
    '2026-04-31',
    '2026-13-01',
    '2026-00-10',
    '2026-12-00',
    '2026-12-32',
    '0000-01-01',
  ])('rechaza la fecha inexistente %s', (date) => {
    expect(isCalendarDate(date)).toBe(false);
  });

  it.each([
    '2026-1-1',
    '26-12-09',
    '2026/12/09',
    '2026-12-09T00:00:00Z',
    '2026-12-09 ',
    ' 2026-12-09',
    '20261209',
    '',
    'hoy',
  ])('rechaza el formato %j', (date) => {
    expect(isCalendarDate(date)).toBe(false);
  });

  it.each([null, undefined, 20261209, new Date(), {}, []])(
    'rechaza lo que no es texto: %s',
    (value) => {
      expect(isCalendarDate(value)).toBe(false);
    },
  );
});

describe('addCalendarDays', () => {
  it('cambia de mes y de año', () => {
    expect(addCalendarDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addCalendarDays('2027-01-01', -1)).toBe('2026-12-31');
    expect(addCalendarDays('2026-01-31', 1)).toBe('2026-02-01');
    expect(addCalendarDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addCalendarDays('2026-12-09', 0)).toBe('2026-12-09');
  });

  it('respeta los años bisiestos', () => {
    expect(addCalendarDays('2024-02-28', 1)).toBe('2024-02-29');
    expect(addCalendarDays('2024-02-28', 2)).toBe('2024-03-01');
    expect(addCalendarDays('2025-02-28', 1)).toBe('2025-03-01');
    expect(addCalendarDays('2024-03-01', -1)).toBe('2024-02-29');
    expect(addCalendarDays('2000-02-28', 1)).toBe('2000-02-29');
    expect(addCalendarDays('1900-02-28', 1)).toBe('1900-03-01');
    expect(addCalendarDays('2100-02-28', 1)).toBe('2100-03-01');
    expect(addCalendarDays('2023-12-31', 366)).toBe('2024-12-31');
    expect(addCalendarDays('2024-12-31', 365)).toBe('2025-12-31');
  });

  it('suma y resta rangos largos', () => {
    expect(addCalendarDays('2026-12-09', 91)).toBe('2027-03-10');
    expect(addCalendarDays('2026-12-09', -21)).toBe('2026-11-18');
    expect(addCalendarDays('2026-12-09', -90)).toBe('2026-09-10');
    expect(addCalendarDays('1970-01-01', 20_000)).toBe('2024-10-04');
    expect(addCalendarDays('1970-01-01', -1)).toBe('1969-12-31');
  });

  it('coincide con la aritmética de Date en UTC durante varios años', () => {
    const start = Date.UTC(2019, 0, 1);
    for (let offset = 0; offset < 365 * 9; offset += 1) {
      const date = new Date(start + offset * 86_400_000).toISOString().slice(0, 10);
      const next = new Date(start + (offset + 40) * 86_400_000).toISOString().slice(0, 10);
      expect(addCalendarDays(date, 40)).toBe(next);
      expect(addCalendarDays(next, -40)).toBe(date);
    }
  });

  it('sumar y restar lo mismo devuelve la fecha original', () => {
    for (const date of ['2024-02-29', '2026-12-31', '2027-01-01', '1999-12-31']) {
      for (const days of [1, 7, 30, 365, 1461, 12_345]) {
        expect(addCalendarDays(addCalendarDays(date, days), -days)).toBe(date);
      }
    }
  });

  it('lanza un error en español con una fecha inválida', () => {
    expect(() => addCalendarDays('2026-02-30', 1)).toThrow(/Fecha de calendario inválida/);
    expect(() => addCalendarDays('hoy', 1)).toThrow(/YYYY-MM-DD/);
  });

  it('lanza un error si los días no son un entero', () => {
    expect(() => addCalendarDays('2026-12-09', 1.5)).toThrow(/entero/);
    expect(() => addCalendarDays('2026-12-09', Number.NaN)).toThrow(/entero/);
    expect(() => addCalendarDays('2026-12-09', Number.POSITIVE_INFINITY)).toThrow(/entero/);
  });

  it('lanza un error si el resultado se sale de los años 0001 a 9999', () => {
    expect(() => addCalendarDays('9999-12-31', 1)).toThrow(/9999/);
    expect(() => addCalendarDays('0001-01-01', -1)).toThrow(/9999/);
  });
});

describe('weekStart', () => {
  it('el lunes es el inicio de su propia semana', () => {
    expect(weekStart('2026-12-07')).toBe('2026-12-07');
    expect(weekStart('2026-11-30')).toBe('2026-11-30');
  });

  it('el domingo pertenece a la semana que empezó el lunes anterior', () => {
    expect(weekStart('2026-12-13')).toBe('2026-12-07');
    expect(weekStart('2026-12-14')).toBe('2026-12-14');
    expect(weekStart('2021-01-03')).toBe('2020-12-28');
  });

  it('cualquier día de la semana da el mismo lunes', () => {
    for (const date of [
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
      '2026-12-13',
    ]) {
      expect(weekStart(date)).toBe('2026-12-07');
    }
  });

  it('cruza el cambio de año', () => {
    expect(weekStart('2027-01-01')).toBe('2026-12-28');
    expect(weekStart('2026-01-01')).toBe('2025-12-29');
    expect(weekStart('2024-01-01')).toBe('2024-01-01');
  });

  it('cruza el 29 de febrero de un año bisiesto', () => {
    expect(weekStart('2024-02-29')).toBe('2024-02-26');
    expect(weekStart('2024-03-01')).toBe('2024-02-26');
    expect(weekStart('2024-03-03')).toBe('2024-02-26');
    expect(weekStart('2024-03-04')).toBe('2024-03-04');
    expect(weekStart('2025-03-01')).toBe('2025-02-24');
  });

  it('siempre devuelve un lunes, de 0 a 6 días antes (comprobado con Date en UTC)', () => {
    const start = Date.UTC(2023, 0, 1);
    for (let offset = 0; offset < 365 * 4; offset += 1) {
      const instant = new Date(start + offset * 86_400_000);
      const date = instant.toISOString().slice(0, 10);
      const monday = weekStart(date);
      const mondayInstant = new Date(`${monday}T00:00:00Z`);
      expect(mondayInstant.getUTCDay()).toBe(1);
      const gap = (instant.getTime() - mondayInstant.getTime()) / 86_400_000;
      expect(gap).toBeGreaterThanOrEqual(0);
      expect(gap).toBeLessThanOrEqual(6);
    }
  });

  it('lanza un error en español con una fecha inválida', () => {
    expect(() => weekStart('2026-02-30')).toThrow(/Fecha de calendario inválida/);
  });

  it('con addCalendarDays da los siete días de la semana que se muestra', () => {
    const monday = weekStart('2026-12-09');
    const week = Array.from({ length: 7 }, (_, i) => addCalendarDays(monday, i));
    expect(week).toEqual([
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
      '2026-12-13',
    ]);
  });
});

describe('contratos del calendario', () => {
  it('la respuesta viaja como JSON', () => {
    const response: EarningsCalendarResponse = {
      from: '2026-12-07',
      to: '2026-12-13',
      items: [
        {
          symbol: 'AVGO',
          date: '2026-12-10',
          hour: 'amc',
          fiscalYear: 2026,
          fiscalQuarter: 4,
          epsEstimate: 1.62,
          epsActual: null,
          revenueEstimate: 14_100_000_000,
          revenueActual: null,
          instrument: { name: 'Broadcom Inc.', type: 'stock' },
          mine: true,
        },
        {
          symbol: 'XYZW',
          date: '2026-12-11',
          hour: null,
          fiscalYear: null,
          fiscalQuarter: null,
          epsEstimate: null,
          epsActual: null,
          revenueEstimate: null,
          revenueActual: null,
          instrument: null,
          mine: false,
        },
      ],
      coverage: { from: '2026-11-18', to: '2027-03-10' },
      state: {
        status: 'ready',
        message: null,
        updatedAt: '2026-12-09T17:00:00Z',
        refreshing: false,
      },
    };
    expect(JSON.parse(JSON.stringify(response))).toEqual(response);
    expect(
      response.items.map((item) => earningsSurprise(item.epsActual, item.epsEstimate)),
    ).toEqual([null, null]);
  });
});
