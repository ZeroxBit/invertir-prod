import { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';

import { US_SESSION_ORIGIN, US_SESSION_TIMEZONE, UTC_ORIGIN } from './candle-plan';
import { InstrumentsRepository, escapeLikePattern } from './instruments.repository';
import type { PrismaService } from '../prisma/prisma.service';

/** Repositorio con un `$queryRaw` simulado; devuelve también el SQL que se habría ejecutado. */
function createRepository(rows: unknown[] = []) {
  const queryRaw = vi.fn().mockResolvedValue(rows);
  const repository = new InstrumentsRepository({ $queryRaw: queryRaw } as unknown as PrismaService);
  const lastSql = (): Prisma.Sql => {
    const [strings, ...values] = queryRaw.mock.calls.at(-1) as [TemplateStringsArray, ...unknown[]];
    // Aplana los fragmentos anidados (`Prisma.sql`) igual que lo hace Prisma al ejecutar; `text`
    // es el SQL con los marcadores de PostgreSQL ($1, $2...).
    return Prisma.sql(strings, ...values);
  };
  return { repository, lastSql };
}

describe('escapeLikePattern', () => {
  it.each([
    ['apple', 'apple'],
    ['100%', '100\\%'],
    ['a_b', 'a\\_b'],
    ['a\\b', 'a\\\\b'],
    ['%_\\', '\\%\\_\\\\'],
  ])('escapa los comodines de %j', (input, expected) => {
    expect(escapeLikePattern(input)).toBe(expected);
  });
});

describe('InstrumentsRepository.search', () => {
  it('envía el texto del usuario como parámetros, nunca dentro del SQL', async () => {
    const hostile = "'; DROP TABLE instruments; --";
    const { repository, lastSql } = createRepository();

    await repository.search(hostile, 10);

    const { text: sql, values } = lastSql();
    expect(sql).not.toContain('DROP');
    expect(sql).toMatch(/\$1/);
    expect(values).toContain(hostile);
    expect(values).toContain(10);
  });

  it('escapa los comodines de LIKE en los patrones de prefijo y de contenido', async () => {
    const { repository, lastSql } = createRepository();

    await repository.search('50%_', 5);

    const { values } = lastSql();
    expect(values).toContain('50\\%\\_%');
    expect(values).toContain('%50\\%\\_%');
    // El texto sin escapar sigue disponible para el operador de similitud `%` y la igualdad.
    expect(values).toContain('50%_');
  });

  it('solo busca instrumentos activos y ordena por exacto, prefijo, seguidos relevantes y similitud', async () => {
    const { repository, lastSql } = createRepository();

    await repository.search('aapl', 10);

    const sql = lastSql().text.replace(/\s+/g, ' ');
    expect(sql).toContain('WHERE is_active');
    expect(sql).toMatch(
      new RegExp(
        'ORDER BY ' +
          '\\(symbol = upper\\(\\$\\d+::text\\)\\) DESC, ' +
          '\\(symbol ILIKE \\$\\d+\\) DESC, ' +
          '\\( is_tracked AND \\(name ILIKE \\$\\d+ OR symbol % \\$\\d+::text OR name % \\$\\d+::text\\) \\) DESC, ' +
          'GREATEST\\(similarity\\(symbol, \\$\\d+::text\\), similarity\\(name, \\$\\d+::text\\)\\) DESC, ' +
          'symbol ASC LIMIT \\$\\d+',
      ),
    );
  });

  it('el criterio de seguidos va DESPUÉS del exacto y del prefijo y ANTES de la similitud', async () => {
    const { repository, lastSql } = createRepository();

    await repository.search('vanguard', 10);

    const order = lastSql().text.slice(lastSql().text.indexOf('ORDER BY'));
    const position = (fragment: string) => order.indexOf(fragment);
    expect(position('symbol = upper(')).toBeGreaterThan(-1);
    expect(position('symbol = upper(')).toBeLessThan(position('symbol ILIKE'));
    expect(position('symbol ILIKE')).toBeLessThan(position('is_tracked'));
    expect(position('is_tracked')).toBeLessThan(position('GREATEST('));
  });

  it('la relevancia mínima de los seguidos usa el texto escapado y sin escapar, nunca el SQL', async () => {
    const { repository, lastSql } = createRepository();

    await repository.search('50%_', 5);

    const { values } = lastSql();
    // WHERE: prefijo, contiene, % símbolo, % nombre; ORDER BY: igual, prefijo, contiene, % símbolo,
    // % nombre, similitud símbolo, similitud nombre; y el límite.
    expect(values).toEqual([
      '50\\%\\_%',
      '%50\\%\\_%',
      '50%_',
      '50%_',
      '50%_',
      '50\\%\\_%',
      '%50\\%\\_%',
      '50%_',
      '50%_',
      '50%_',
      '50%_',
      5,
    ]);
  });

  it('devuelve las filas tal cual', async () => {
    const rows = [{ symbol: 'AAPL' }];
    const { repository } = createRepository(rows);

    await expect(repository.search('aapl', 10)).resolves.toBe(rows);
  });
});

describe('InstrumentsRepository.findCandles', () => {
  const row = (time: string) => ({
    time: new Date(time),
    open: 1,
    high: 2,
    low: 0.5,
    close: 1.5,
    volume: 100,
  });

  it('convierte la hora de las filas a segundos Unix', async () => {
    const { repository } = createRepository([row('2026-03-02T14:30:00.000Z')]);

    const candles = await repository.findCandles({
      instrumentId: 1,
      plan: { kind: 'direct', source: 'candles_1m' },
      limit: 10,
    });

    expect(candles).toEqual([
      { time: 1772461800, open: 1, high: 2, low: 0.5, close: 1.5, volume: 100 },
    ]);
  });

  it('lee las últimas velas guardadas, con el rango como parámetros', async () => {
    const { repository, lastSql } = createRepository();

    await repository.findCandles({
      instrumentId: 7,
      plan: { kind: 'direct', source: 'candles_1d' },
      from: new Date('2026-01-01T00:00:00.000Z'),
      to: new Date('2026-02-01T00:00:00.000Z'),
      limit: 20,
    });

    const { text: sql, values } = lastSql();
    const flat = sql.replace(/\s+/g, ' ');
    expect(flat).toContain('FROM candles_1d');
    expect(flat).toContain('ORDER BY time DESC LIMIT');
    expect(flat).toContain('ORDER BY start ASC');
    expect(values).toEqual([7, '2026-01-01T00:00:00.000Z', '2026-02-01T00:00:00.000Z', 20]);
  });

  it('sin from ni to no añade filtros de tiempo', async () => {
    const { repository, lastSql } = createRepository();

    await repository.findCandles({
      instrumentId: 7,
      plan: { kind: 'direct', source: 'candles_1m' },
      limit: 20,
    });

    expect(lastSql().text).not.toContain('time >=');
    expect(lastSql().text).not.toContain('time <=');
    expect(lastSql().values).toEqual([7, 20]);
  });

  it('agrega con time_bucket con zona horaria y origen (sesión de EE.UU.)', async () => {
    const { repository, lastSql } = createRepository();

    await repository.findCandles({
      instrumentId: 1,
      plan: {
        kind: 'bucket',
        source: 'candles_1m',
        width: '1 hour',
        timezone: US_SESSION_TIMEZONE,
        origin: US_SESSION_ORIGIN,
      },
      limit: 100,
    });

    const { text: sql, values } = lastSql();
    const flat = sql.replace(/\s+/g, ' ');
    expect(flat).toContain('time_bucket($1::interval, time, $2::text, $3::timestamptz) AS bucket');
    expect(flat).toContain('first(open, time) AS open');
    expect(flat).toContain('max(high) AS high');
    expect(flat).toContain('min(low) AS low');
    expect(flat).toContain('last(close, time) AS close');
    expect(flat).toContain('sum(volume) AS volume');
    expect(flat).toContain('FROM candles_1m');
    expect(flat).toContain('GROUP BY 1');
    expect(flat).toContain('ORDER BY bucket DESC LIMIT');
    expect(values).toEqual(['1 hour', 'America/New_York', US_SESSION_ORIGIN, 1, 100]);
  });

  it('agrega las semanas desde candles_1d en UTC', async () => {
    const { repository, lastSql } = createRepository();

    await repository.findCandles({
      instrumentId: 1,
      plan: {
        kind: 'bucket',
        source: 'candles_1d',
        width: '1 week',
        timezone: 'UTC',
        origin: UTC_ORIGIN,
      },
      limit: 10,
    });

    const { text: sql, values } = lastSql();
    expect(sql).toContain('FROM candles_1d');
    expect(values.slice(0, 3)).toEqual(['1 week', 'UTC', UTC_ORIGIN]);
  });

  it('con rango, lee los buckets completos de los extremos y filtra por el inicio del bucket', async () => {
    const { repository, lastSql } = createRepository();

    await repository.findCandles({
      instrumentId: 1,
      plan: {
        kind: 'bucket',
        source: 'candles_1m',
        width: '1 hour',
        timezone: US_SESSION_TIMEZONE,
        origin: US_SESSION_ORIGIN,
      },
      from: new Date('2026-03-02T15:00:00.000Z'),
      to: new Date('2026-03-02T20:00:00.000Z'),
      limit: 100,
    });

    const { text: sql, values } = lastSql();
    const flat = sql.replace(/\s+/g, ' ');
    expect(flat).toContain('AND time >= time_bucket(');
    expect(flat).toContain("AT TIME ZONE 'UTC') + $");
    expect(flat).toContain('AND bucket >= $');
    expect(flat).toContain('AND bucket <= $');
    expect(values).toContain('2026-03-02T15:00:00.000Z');
    expect(values).toContain('2026-03-02T20:00:00.000Z');
  });
});
