import { describe, expect, it } from 'vitest';
import { DAY_FEATURED, groupByDay } from './group';
import { makeEarning } from './test-fixtures';

const symbols = (list: { symbol: string }[]) => list.map((item) => item.symbol);

describe('groupByDay', () => {
  it('agrupa por día, en orden, y solo los días con empresas', () => {
    const days = groupByDay([
      makeEarning('C', { date: '2026-12-11' }),
      makeEarning('A', { date: '2026-12-07' }),
      makeEarning('B', { date: '2026-12-07' }),
    ]);

    expect(days.map((day) => [day.date, day.total])).toEqual([
      ['2026-12-07', 2],
      ['2026-12-11', 1],
    ]);
  });

  it('dentro de un día separa por momento: antes de la apertura, durante, tras el cierre y sin hora', () => {
    const [day] = groupByDay([
      makeEarning('NOHOUR', { hour: null }),
      makeEarning('AMC', { hour: 'amc' }),
      makeEarning('DMH', { hour: 'dmh' }),
      makeEarning('BMO', { hour: 'bmo' }),
    ]);

    expect(day?.sessions.map((s) => [s.hour, symbols(s.items)])).toEqual([
      ['bmo', ['BMO']],
      ['dmh', ['DMH']],
      ['amc', ['AMC']],
      [null, ['NOHOUR']],
    ]);
  });

  it('no crea grupos vacíos', () => {
    const [day] = groupByDay([makeEarning('A', { hour: 'amc' }), makeEarning('B', { hour: null })]);

    expect(day?.sessions.map((s) => s.hour)).toEqual(['amc', null]);
  });

  it('dentro de cada momento, los de más ingresos estimados primero y los sin estimación al final', () => {
    const [day] = groupByDay([
      makeEarning('SMALL', { revenueEstimate: 1e6 }),
      makeEarning('NONE', { revenueEstimate: null }),
      makeEarning('HUGE', { revenueEstimate: 9e10 }),
      makeEarning('MID', { revenueEstimate: 5e8 }),
    ]);

    expect(symbols(day!.sessions[0]!.items)).toEqual(['HUGE', 'MID', 'SMALL', 'NONE']);
  });

  it('no hace falta que la entrada venga ordenada', () => {
    const shuffled = [
      makeEarning('B', { date: '2026-12-08', hour: 'amc', revenueEstimate: 2 }),
      makeEarning('A', { date: '2026-12-08', hour: 'bmo', revenueEstimate: 1 }),
      makeEarning('Z', { date: '2026-12-07', hour: 'amc' }),
    ];

    const days = groupByDay(shuffled);

    expect(days.map((day) => day.date)).toEqual(['2026-12-07', '2026-12-08']);
    expect(days[1]?.sessions.map((s) => s.hour)).toEqual(['bmo', 'amc']);
  });

  it('un mismo símbolo en dos días va en cada uno', () => {
    const days = groupByDay([
      makeEarning('A', { date: '2026-12-07' }),
      makeEarning('A', { date: '2026-12-08' }),
    ]);

    expect(days.map((day) => symbols(day.sessions[0]!.items))).toEqual([['A'], ['A']]);
  });

  it('sin empresas no hay días', () => {
    expect(groupByDay([])).toEqual([]);
  });
});

describe('las empresas más grandes del día', () => {
  /** 30 empresas el mismo día: 15 antes de la apertura (pequeñas) y 15 tras el cierre (grandes). */
  const day = () =>
    groupByDay([
      ...Array.from({ length: 15 }, (_, i) =>
        makeEarning(`SMALL${i}`, { hour: 'bmo', revenueEstimate: 1_000 + i }),
      ),
      ...Array.from({ length: 15 }, (_, i) =>
        makeEarning(`BIG${i}`, { hour: 'amc', revenueEstimate: 1_000_000 + i }),
      ),
    ])[0]!;

  it('son 20 por día', () => {
    expect(DAY_FEATURED).toBe(20);
    const { featured, rest, total } = day();

    expect(featured.flatMap((s) => s.items)).toHaveLength(20);
    expect(rest).toBe(10);
    expect(total).toBe(30);
  });

  it('son las de más ingresos de todo el día, no las primeras de la lista: una grande tras el cierre entra antes que una pequeña de antes de la apertura', () => {
    const { featured } = day();

    // Las 15 grandes (tras el cierre) y las 5 pequeñas con más ingresos (antes de la apertura).
    expect(featured.map((s) => [s.hour, s.items.length])).toEqual([
      ['bmo', 5],
      ['amc', 15],
    ]);
    expect(symbols(featured[0]!.items)).toEqual([
      'SMALL14',
      'SMALL13',
      'SMALL12',
      'SMALL11',
      'SMALL10',
    ]);
  });

  it('conservan el orden del calendario y las demás siguen en `sessions`', () => {
    const { sessions, featured } = day();

    expect(sessions.flatMap((s) => s.items)).toHaveLength(30);
    expect(symbols(featured[1]!.items)).toEqual(symbols(sessions[1]!.items));
  });

  it('un grupo sin ninguna de las 20 más grandes no aparece al principio', () => {
    const [full] = groupByDay([
      ...Array.from({ length: 20 }, (_, i) =>
        makeEarning(`BIG${i}`, { hour: 'amc', revenueEstimate: 1e9 + i }),
      ),
      makeEarning('TINY', { hour: 'bmo', revenueEstimate: 5 }),
    ]);

    expect(full?.featured.map((s) => s.hour)).toEqual(['amc']);
    expect(full?.rest).toBe(1);
  });

  it('con 20 o menos no queda nada por ver', () => {
    const [few] = groupByDay(Array.from({ length: 20 }, (_, i) => makeEarning(`S${i}`)));

    expect(few?.rest).toBe(0);
    expect(few?.featured).toEqual(few?.sessions);
  });

  it('las que no tienen ingresos estimados entran las últimas, y a igualdad por orden de entrada', () => {
    const [d] = groupByDay(
      [
        makeEarning('N1', { revenueEstimate: null }),
        makeEarning('N2', { revenueEstimate: null }),
        makeEarning('R1', { revenueEstimate: 10 }),
      ],
      2,
    );

    expect(symbols(d!.featured[0]!.items)).toEqual(['R1', 'N1']);
  });
});
