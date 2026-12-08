import { beforeEach, describe, expect, it } from 'vitest';

import {
  computeHistory,
  type DailyClose,
  type LedgerInstrument,
  type LedgerTransaction,
} from '../src';
import {
  buy,
  businessDays,
  dailyCloses,
  dividend,
  fxTable,
  instrument,
  resetIds,
  sell,
  split,
} from './helpers';

beforeEach(resetIds);

const AAPL = instrument(1, 'AAPL');

function history(options: {
  transactions: LedgerTransaction[];
  closes: Record<number, readonly DailyClose[]>;
  instruments?: LedgerInstrument[];
  from?: string | null;
  to?: string;
  currency?: 'USD' | 'MXN';
  fx?: ReturnType<typeof fxTable>;
  current?: { date: string; value: number | null; netContributed: number | null };
}) {
  return computeHistory({
    transactions: options.transactions,
    instruments: options.instruments ?? [AAPL],
    closes: new Map(Object.entries(options.closes).map(([id, c]) => [Number(id), c])),
    fx: options.fx ?? fxTable({}),
    currency: options.currency ?? 'USD',
    from: options.from ?? null,
    to: options.to ?? '2026-12-07',
    ...(options.current === undefined ? {} : { current: options.current }),
  });
}

/** Cierres de todos los días naturales con el mismo valor antes del split y otro después. */
function stepCloses(from: string, days: number, splitDate: string, before: number, after: number) {
  return dailyCloses(
    from,
    Array.from({ length: days }, () => 0),
  ).map(({ date }) => ({
    date,
    close: date < splitDate ? before : after,
  }));
}

describe('caso B: splits en la serie', () => {
  const transactions = [
    buy(1, '2026-01-05', '10', '400'),
    split(1, '2026-06-01', 1, 4),
    sell(1, '2026-07-01', '10', '120'),
  ];

  function valueOn(date: string, closes: readonly DailyClose[]): number | null {
    const point = history({ transactions, closes: { 1: closes } }).find((p) => p.date === date);
    return point === undefined ? null : point.value;
  }

  it('con velas ajustadas por split, el 2026-03-02 vale 4200', () => {
    const adjusted = dailyCloses(
      '2026-01-01',
      Array.from({ length: 300 }, () => 105),
    );
    expect(valueOn('2026-03-02', adjusted)).toBe(4200);
  });

  it('con velas sin ajustar (420 antes y 105 después), el 2026-03-02 también vale 4200', () => {
    const unadjusted = stepCloses('2026-01-01', 300, '2026-06-01', 420, 105);
    expect(valueOn('2026-03-02', unadjusted)).toBe(4200);
  });

  it('tras el split, ambas convenciones dan el mismo valor', () => {
    const adjusted = dailyCloses(
      '2026-01-01',
      Array.from({ length: 300 }, () => 105),
    );
    const unadjusted = stepCloses('2026-01-01', 300, '2026-06-01', 420, 105);
    for (const closes of [adjusted, unadjusted]) {
      expect(valueOn('2026-06-01', closes)).toBe(4200); // 40 × 105
      expect(valueOn('2026-06-15', closes)).toBe(4200);
      expect(valueOn('2026-07-01', closes)).toBe(3150); // tras vender 10, quedan 30
    }
  });

  it('el capital neto aportado es el mismo con ambas', () => {
    const closes = dailyCloses(
      '2026-01-01',
      Array.from({ length: 300 }, () => 105),
    );
    const points = history({ transactions, closes: { 1: closes } });
    expect(points.find((p) => p.date === '2026-03-02')!.netContributed).toBe(4000);
    expect(points.find((p) => p.date === '2026-07-01')!.netContributed).toBe(2800);
  });

  it('sin velas anteriores al split, se suponen ajustadas', () => {
    // solo hay cierres desde el split: no se puede comparar y la cantidad se multiplica
    const closes = dailyCloses(
      '2026-06-01',
      Array.from({ length: 30 }, () => 105),
    );
    const points = history({
      transactions: [buy(1, '2026-06-01', '10', '400'), split(1, '2026-06-02', 1, 4)],
      closes: { 1: closes },
      to: '2026-06-10',
    });
    // el 2026-06-01 se tenían 10 y vienen 4 por 1: 40 × 105 = 4200 (con un cierre ajustado)
    expect(points.find((p) => p.date === '2026-06-01')!.value).toBe(4200);
  });

  it('un split 3 a 2 sin ajustar (el precio sube 1,5 veces) no multiplica', () => {
    const closes = stepCloses('2026-01-01', 200, '2026-03-01', 100, 150);
    const points = history({
      transactions: [buy(1, '2026-01-05', '9', '100'), split(1, '2026-03-01', 3, 2)],
      closes: { 1: closes },
      to: '2026-04-01',
    });
    expect(points.find((p) => p.date === '2026-02-01')!.value).toBe(900); // 9 × 100
    expect(points.find((p) => p.date === '2026-03-02')!.value).toBe(900); // 6 × 150
  });

  it('un split 3 a 2 ajustado multiplica las fechas anteriores por 2/3', () => {
    const closes = dailyCloses(
      '2026-01-01',
      Array.from({ length: 200 }, () => 150),
    );
    const points = history({
      transactions: [buy(1, '2026-01-05', '9', '100'), split(1, '2026-03-01', 3, 2)],
      closes: { 1: closes },
      to: '2026-04-01',
    });
    expect(points.find((p) => p.date === '2026-02-01')!.value).toBeCloseTo(900, 10); // 9 × 2/3 × 150
    expect(points.find((p) => p.date === '2026-03-02')!.value).toBeCloseTo(900, 10);
  });

  it('con varios splits, cada uno se decide por separado', () => {
    // split 1→2 el 2026-03-01 con velas AJUSTADAS (el cierre no salta) y split 1→3 el 2026-06-01
    // con velas SIN ajustar (el cierre cae a un tercio)
    const closes = dailyCloses(
      '2026-01-01',
      Array.from({ length: 200 }, () => 0),
    ).map(({ date }) => ({
      date,
      close: date < '2026-06-01' ? 300 : 100,
    }));
    const points = history({
      transactions: [
        buy(1, '2026-01-05', '10', '300'),
        split(1, '2026-03-01', 1, 2),
        split(1, '2026-06-01', 1, 3),
      ],
      closes: { 1: closes },
      to: '2026-07-01',
    });
    // el 2026-02-01: 10 × 2 (el primer split está ajustado) × 300 (la serie no se ajustó por el segundo)... pero el segundo split
    // ya no multiplica, así que: 10 × 2 × 300 = 6000
    expect(points.find((p) => p.date === '2026-02-01')!.value).toBe(6000);
    // el 2026-04-01 (entre los dos): 20 × 300 = 6000
    expect(points.find((p) => p.date === '2026-04-01')!.value).toBe(6000);
    // el 2026-06-15 (tras ambos): 60 × 100 = 6000
    expect(points.find((p) => p.date === '2026-06-15')!.value).toBe(6000);
  });
});

describe('fechas de la serie', () => {
  const days = businessDays('2026-01-05', 40); // 2026-01-05 a 2026-03-02
  const closes = days.map((date, i) => ({ date, close: 100 + i }));

  it('un punto por cada fecha con vela de un instrumento que se tiene, más los días con operaciones', () => {
    const points = history({
      transactions: [
        buy(1, '2026-01-10', '1', '100'), // sábado, sin vela
        dividend(1, '2026-01-31', '1'), // sábado
      ],
      closes: { 1: closes },
      to: '2026-02-06',
    });
    const dates = points.map((p) => p.date);
    expect(dates[0]).toBe('2026-01-10'); // el día de la compra, sin vela
    expect(dates).toContain('2026-01-12');
    expect(dates).toContain('2026-01-31');
    expect(dates).not.toContain('2026-01-11'); // domingo sin nada
    expect(dates).not.toContain('2026-01-09'); // vela anterior a tener la posición
    expect(dates[dates.length - 1]).toBe('2026-02-06');
    expect(dates).toEqual([...new Set(dates)].sort());
  });

  it('con from null empieza en la primera operación', () => {
    const points = history({
      transactions: [buy(1, '2026-01-12', '1', '100')],
      closes: { 1: closes },
      to: '2026-01-16',
    });
    expect(points.map((p) => p.date)).toEqual([
      '2026-01-12',
      '2026-01-13',
      '2026-01-14',
      '2026-01-15',
      '2026-01-16',
    ]);
  });

  it('con from, solo desde esa fecha; y el capital aportado incluye las operaciones anteriores', () => {
    const points = history({
      transactions: [
        buy(1, '2026-01-12', '2', '100', { fee: '4' }),
        buy(1, '2026-01-20', '1', '110'),
      ],
      closes: { 1: closes },
      from: '2026-01-15',
      to: '2026-01-21',
    });
    expect(points[0]!.date).toBe('2026-01-15');
    expect(points[0]!.netContributed).toBe(204);
    expect(points.find((p) => p.date === '2026-01-20')!.netContributed).toBe(314);
    expect(points.find((p) => p.date === '2026-01-15')!.value).toBe(
      2 * closes.find((c) => c.date === '2026-01-15')!.close,
    );
  });

  it('con to, hasta esa fecha inclusive', () => {
    const points = history({
      transactions: [buy(1, '2026-01-12', '1', '100')],
      closes: { 1: closes },
      to: '2026-01-14',
    });
    expect(points[points.length - 1]!.date).toBe('2026-01-14');
  });

  it('no incluye las fechas en que no se tiene nada, salvo las de operaciones', () => {
    const points = history({
      transactions: [
        buy(1, '2026-01-12', '1', '100'),
        sell(1, '2026-01-14', '1', '105'),
        buy(1, '2026-01-21', '1', '110'),
      ],
      closes: { 1: closes },
      to: '2026-01-23',
    });
    expect(points.map((p) => p.date)).toEqual([
      '2026-01-12',
      '2026-01-13',
      '2026-01-14', // vende todo: punto con valor 0
      '2026-01-21',
      '2026-01-22',
      '2026-01-23',
    ]);
    expect(points[2]!.value).toBe(0);
  });

  it('sin operaciones o con from posterior a to, la serie está vacía', () => {
    expect(history({ transactions: [], closes: {} })).toEqual([]);
    expect(
      history({
        transactions: [buy(1, '2026-01-12', '1', '100')],
        closes: { 1: closes },
        from: '2026-02-01',
        to: '2026-01-15',
      }),
    ).toEqual([]);
  });
});

describe('valor de cada fecha', () => {
  it('precio = último cierre en esa fecha o antes, con 10 días naturales como máximo', () => {
    const closes: DailyClose[] = [
      { date: '2026-01-05', close: 100 },
      { date: '2026-02-20', close: 200 },
    ];
    const points = history({
      transactions: [
        buy(1, '2026-01-05', '1', '100'),
        dividend(1, '2026-01-15', '1'), // 10 días tras el cierre: se valora
        dividend(1, '2026-01-16', '1'), // 11 días: sin precio
        dividend(1, '2026-02-20', '1'),
      ],
      closes: { 1: closes },
      to: '2026-02-20',
    });
    expect(points.find((p) => p.date === '2026-01-15')!.value).toBe(100);
    expect(points.find((p) => p.date === '2026-01-16')!.value).toBeNull();
    expect(points.find((p) => p.date === '2026-02-20')!.value).toBe(200);
  });

  it('si falta el precio de algún instrumento con posición, value es null (no se sustituye por 0)', () => {
    const MSFT = instrument(2, 'MSFT');
    const closes = dailyCloses(
      '2026-01-01',
      Array.from({ length: 30 }, () => 100),
    );
    const points = history({
      transactions: [buy(1, '2026-01-05', '1', '100'), buy(2, '2026-01-06', '1', '100')],
      closes: { 1: closes }, // MSFT no tiene velas
      instruments: [AAPL, MSFT],
      to: '2026-01-20',
    });
    expect(points.find((p) => p.date === '2026-01-05')!.value).toBe(100);
    expect(points.find((p) => p.date === '2026-01-06')!.value).toBeNull();
    expect(points.find((p) => p.date === '2026-01-20')!.value).toBeNull();
    // el capital aportado no depende de los precios
    expect(points.find((p) => p.date === '2026-01-20')!.netContributed).toBe(200);
  });

  it('suma varios instrumentos', () => {
    const MSFT = instrument(2, 'MSFT');
    const points = history({
      transactions: [buy(1, '2026-01-05', '2', '100'), buy(2, '2026-01-05', '3', '50')],
      closes: {
        1: dailyCloses(
          '2026-01-01',
          Array.from({ length: 30 }, (_, i) => 100 + i),
        ),
        2: dailyCloses(
          '2026-01-01',
          Array.from({ length: 30 }, (_, i) => 50 + 2 * i),
        ),
      },
      instruments: [AAPL, MSFT],
      to: '2026-01-10',
    });
    // 2026-01-10 es el día 10: cierres 109 y 68
    expect(points.find((p) => p.date === '2026-01-10')!.value).toBe(2 * 109 + 3 * 68);
  });

  it('el capital neto aportado resta las ventas y los dividendos netos', () => {
    const closes = dailyCloses(
      '2026-01-01',
      Array.from({ length: 60 }, () => 100),
    );
    const points = history({
      transactions: [
        buy(1, '2026-01-05', '10', '100', { fee: '5' }),
        sell(1, '2026-01-15', '4', '110', { fee: '2' }),
        dividend(1, '2026-01-20', '20', { fee: '3' }),
      ],
      closes: { 1: closes },
      to: '2026-01-25',
    });
    expect(points.find((p) => p.date === '2026-01-10')!.netContributed).toBe(1005);
    expect(points.find((p) => p.date === '2026-01-15')!.netContributed).toBe(1005 - 438);
    expect(points.find((p) => p.date === '2026-01-25')!.netContributed).toBe(1005 - 438 - 17);
  });

  it('convierte con el tipo de cambio de cada fecha (GBX en MXN)', () => {
    const ETF = instrument(2, 'CSPX.L', { type: 'etf', currency: 'GBX' });
    const gbp = dailyCloses(
      '2026-01-01',
      Array.from({ length: 30 }, (_, i) => 1.2 + i / 100),
    );
    const mxn = dailyCloses(
      '2026-01-01',
      Array.from({ length: 30 }, (_, i) => 17 + i / 10),
    );
    const points = history({
      transactions: [buy(2, '2026-01-05', '2', '40000', { fxRate: '1.25' })],
      closes: {
        2: dailyCloses(
          '2026-01-01',
          Array.from({ length: 30 }, () => 42000),
        ),
      },
      instruments: [ETF],
      fx: fxTable({ daily: { 'GBP/USD': gbp, 'USD/MXN': mxn } }),
      currency: 'MXN',
      to: '2026-01-10',
    });
    // 2026-01-10 es el día 10: GBP/USD 1,29; USD/MXN 17,9 → 2 × 420 GBP = 840 GBP
    expect(points.find((p) => p.date === '2026-01-10')!.value).toBeCloseTo(840 * 1.29 * 17.9, 8);
    // la compra usa el fxRate de la operación (1,25) y el USD/MXN del 2026-01-05 (17,4)
    expect(points.find((p) => p.date === '2026-01-10')!.netContributed).toBeCloseTo(
      800 * 1.25 * 17.4,
      8,
    );
  });

  it('si falta un tipo de cambio, value (o el capital aportado) es null', () => {
    const EUR = instrument(3, 'SAP', { currency: 'EUR' });
    const points = history({
      transactions: [buy(3, '2026-01-05', '1', '100')],
      closes: {
        3: dailyCloses(
          '2026-01-01',
          Array.from({ length: 30 }, () => 100),
        ),
      },
      instruments: [EUR],
      fx: fxTable({ daily: { 'EUR/USD': [{ date: '2026-01-08', close: 1.1 }] } }),
      to: '2026-01-10',
    });
    expect(points.find((p) => p.date === '2026-01-05')!.value).toBeNull();
    expect(points.find((p) => p.date === '2026-01-05')!.netContributed).toBeNull();
    expect(points.find((p) => p.date === '2026-01-10')!.value).toBeCloseTo(110, 10);
    expect(points.find((p) => p.date === '2026-01-10')!.netContributed).toBeNull(); // sigue sin dato
  });
});

describe('punto actual', () => {
  const closes = dailyCloses(
    '2026-01-01',
    Array.from({ length: 60 }, () => 100),
  );
  const transactions = [buy(1, '2026-01-05', '1', '100')];

  it('es el último punto: se añade si no hay uno de esa fecha', () => {
    const points = history({
      transactions,
      closes: { 1: closes },
      to: '2026-01-10',
      current: { date: '2026-01-12', value: 123, netContributed: 100 },
    });
    expect(points[points.length - 1]).toEqual({
      date: '2026-01-12',
      value: 123,
      netContributed: 100,
    });
    expect(points).toHaveLength(7); // 2026-01-05 a 2026-01-10 más el punto actual
  });

  it('sustituye al punto de esa fecha si existe', () => {
    const points = history({
      transactions,
      closes: { 1: closes },
      to: '2026-01-10',
      current: { date: '2026-01-10', value: 999, netContributed: 100 },
    });
    expect(points.filter((p) => p.date === '2026-01-10')).toEqual([
      { date: '2026-01-10', value: 999, netContributed: 100 },
    ]);
    expect(points[points.length - 1]!.date).toBe('2026-01-10');
    expect(points).toHaveLength(6);
  });

  it('con una serie vacía, es el único punto', () => {
    expect(
      history({
        transactions: [],
        closes: {},
        current: { date: '2026-01-12', value: 0, netContributed: 0 },
      }),
    ).toEqual([{ date: '2026-01-12', value: 0, netContributed: 0 }]);
  });
});

describe('entradas inválidas', () => {
  it('cierres desordenados lanzan un error', () => {
    expect(() =>
      history({
        transactions: [buy(1, '2026-01-05', '1', '100')],
        closes: {
          1: [
            { date: '2026-01-06', close: 1 },
            { date: '2026-01-05', close: 1 },
          ],
        },
      }),
    ).toThrow(RangeError);
  });

  it('un instrumento desconocido lanza un error', () => {
    expect(() => history({ transactions: [buy(9, '2026-01-05', '1', '100')], closes: {} })).toThrow(
      RangeError,
    );
  });

  it('fechas de rango inválidas lanzan un error', () => {
    expect(() => history({ transactions: [], closes: {}, to: '2026/12/07' })).toThrow(RangeError);
    expect(() => history({ transactions: [], closes: {}, from: '2026-13-01' })).toThrow(RangeError);
  });

  it('los cierres que no son un número positivo se descartan (cuentan como que faltan)', () => {
    const points = history({
      transactions: [buy(1, '2026-01-05', '1', '100')],
      closes: {
        1: [
          { date: '2026-01-05', close: 100 },
          { date: '2026-01-06', close: Number.NaN },
          { date: '2026-01-07', close: 0 },
        ],
      },
      to: '2026-01-07',
    });
    expect(points.map((p) => p.date)).toEqual(['2026-01-05']);
  });
});

describe('rendimiento', () => {
  it('30 posiciones × 5000 sesiones: no recorre las operaciones enteras en cada fecha', () => {
    const SESSIONS = 5000;
    const dates = businessDays('2006-01-02', SESSIONS);
    const instruments: LedgerInstrument[] = [];
    const transactions: LedgerTransaction[] = [];
    const closes = new Map<number, DailyClose[]>();
    for (let id = 1; id <= 30; id++) {
      const usd = id % 3 !== 0;
      instruments.push(instrument(id, `SYM${id}`, { currency: usd ? 'USD' : 'EUR' }));
      closes.set(
        id,
        dates.map((date, i) => ({ date, close: 50 + id + Math.sin(i / 50 + id) * 10 })),
      );
      // unas 100 operaciones por instrumento repartidas a lo largo de todo el periodo
      for (let k = 0; k < 50; k++) {
        const buyDate = dates[k * 90]!;
        const sellDate = dates[k * 90 + 40]!;
        transactions.push(buy(id, buyDate, '10', '50'), sell(id, sellDate, '5', '55'));
      }
    }
    const eurUsd = dates.map((date) => ({ date, close: 1.1 }));
    const usdMxn = dates.map((date) => ({ date, close: 18 }));
    const points = computeHistory({
      transactions,
      instruments,
      closes,
      fx: fxTable({ daily: { 'EUR/USD': eurUsd, 'USD/MXN': usdMxn } }),
      currency: 'MXN',
      from: null,
      to: dates[SESSIONS - 1]!,
    });
    // un punto por sesión (siempre se tiene alguna posición abierta)
    expect(points.length).toBeGreaterThan(SESSIONS - 100);
    expect(points.every((p) => p.value !== null && p.netContributed !== null)).toBe(true);
    // 30 × 50 × 2 = 3000 operaciones; con un recorrido completo por fecha serían 15 millones de
    // pasos con Decimal y el test agotaría el tiempo (no se mide el reloj: solo se vigila que no explote)
  }, 30_000);
});
