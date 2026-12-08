import { describe, expect, it } from 'vitest';
import { dayLabel, groupNewsByDay } from './group-by-day';
import { makeNews } from './test-fixtures';

const at = (iso: string, id: number) => makeNews(id, { publishedAt: iso });
const summary = (groups: ReturnType<typeof groupNewsByDay>) =>
  groups.map((group) => [group.key, group.label, group.items.map((item) => item.id)]);

describe('groupNewsByDay', () => {
  // Lima es UTC-5 todo el año: las 23:30 del 7 de diciembre allí son las 04:30 del 8 en UTC.
  const lima = 'America/Lima';
  const now = new Date('2026-12-08T03:00:00.000Z'); // 22:00 del lunes 7 en Lima

  it('agrupa por el día de la zona, no por el de UTC (cerca de la medianoche)', () => {
    const items = [
      at('2026-12-08T04:30:00.000Z', 4), // 23:30 del 7 en Lima, ya es el 8 en UTC
      at('2026-12-08T04:59:00.000Z', 3), // 23:59 del 7 en Lima
      at('2026-12-08T05:00:00.000Z', 5), // 00:00 del 8 en Lima
      at('2026-12-07T05:00:00.000Z', 2), // 00:00 del 7 en Lima
      at('2026-12-07T04:59:00.000Z', 1), // 23:59 del 6 en Lima
    ].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));

    const groups = groupNewsByDay(items, {
      timeZone: lima,
      now: new Date('2026-12-08T05:30:00.000Z'),
    });

    expect(summary(groups)).toEqual([
      ['2026-12-08', 'Hoy', [5]],
      ['2026-12-07', 'Ayer', [3, 4, 2]],
      ['2026-12-06', 'domingo 6 de diciembre', [1]],
    ]);
  });

  it('la misma noticia es del día siguiente en UTC', () => {
    const items = [at('2026-12-08T04:30:00.000Z', 1)];

    expect(summary(groupNewsByDay(items, { timeZone: lima, now }))).toEqual([
      ['2026-12-07', 'Hoy', [1]],
    ]);
    expect(summary(groupNewsByDay(items, { timeZone: 'UTC', now }))).toEqual([
      ['2026-12-08', 'Hoy', [1]],
    ]);
  });

  it('hacia el este de UTC una noticia de la tarde ya es del día siguiente', () => {
    // 19:30 del 7 en UTC = 04:30 del 8 en Tokio (UTC+9).
    const items = [at('2026-12-07T19:30:00.000Z', 1)];

    expect(
      summary(
        groupNewsByDay(items, {
          timeZone: 'Asia/Tokyo',
          now: new Date('2026-12-07T20:00:00.000Z'),
        }),
      ),
    ).toEqual([['2026-12-08', 'Hoy', [1]]]);
  });

  it('mantiene el orden de la lista y el de los días', () => {
    const items = [
      at('2026-12-07T20:00:00.000Z', 4),
      at('2026-12-07T10:00:00.000Z', 3),
      at('2026-12-04T20:00:00.000Z', 2),
      at('2026-12-01T20:00:00.000Z', 1),
    ];

    const groups = groupNewsByDay(items, {
      timeZone: 'UTC',
      now: new Date('2026-12-07T21:00:00.000Z'),
    });

    expect(summary(groups)).toEqual([
      ['2026-12-07', 'Hoy', [4, 3]],
      ['2026-12-04', 'viernes 4 de diciembre', [2]],
      ['2026-12-01', 'martes 1 de diciembre', [1]],
    ]);
  });

  it('sin saber qué día es (servidor) todos llevan la fecha completa', () => {
    const items = [at('2026-12-07T20:00:00.000Z', 2), at('2026-12-06T20:00:00.000Z', 1)];

    expect(
      groupNewsByDay(items, { timeZone: 'UTC', now: null }).map((group) => group.label),
    ).toEqual(['lunes 7 de diciembre', 'domingo 6 de diciembre']);
  });

  it('una fecha de otro año lleva el año', () => {
    const items = [at('2025-12-30T12:00:00.000Z', 1)];

    expect(
      groupNewsByDay(items, { timeZone: 'UTC', now: new Date('2026-01-02T12:00:00.000Z') })[0]
        ?.label,
    ).toBe('martes 30 de diciembre de 2025');
  });

  it('"Ayer" cruza el cambio de mes y de año', () => {
    const items = [at('2025-12-31T12:00:00.000Z', 1)];

    expect(
      groupNewsByDay(items, { timeZone: 'UTC', now: new Date('2026-01-01T09:00:00.000Z') })[0]
        ?.label,
    ).toBe('Ayer');
  });

  it('una fecha ilegible va a un grupo propio y no rompe nada', () => {
    const groups = groupNewsByDay([at('mañana', 1)], { timeZone: 'UTC', now });

    expect(summary(groups)).toEqual([['sin-fecha', 'Sin fecha', [1]]]);
  });

  it('sin noticias no hay grupos', () => {
    expect(groupNewsByDay([], { timeZone: 'UTC', now })).toEqual([]);
  });
});

describe('dayLabel', () => {
  it('Hoy y Ayer se deciden con el día de la zona de `now`', () => {
    const options = { timeZone: 'America/Lima', now: new Date('2026-12-08T03:00:00.000Z') };

    expect(dayLabel('2026-12-07', options)).toBe('Hoy');
    expect(dayLabel('2026-12-06', options)).toBe('Ayer');
    expect(dayLabel('2026-12-05', options)).toBe('sábado 5 de diciembre');
  });
});
