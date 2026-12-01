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
  return { repository, lastSql, queryRaw };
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

describe('InstrumentsRepository.findStats', () => {
  const since = new Date('2025-12-01T15:00:00.000Z');

  it('hace UNA consulta agregada con el instrumento y el inicio del periodo como parámetros', async () => {
    const { repository, lastSql, queryRaw } = createRepository([
      { high: 199.6, low: 124.2, sessions: 251, averageVolume: 6.1e7 },
    ]);

    const row = await repository.findStats(7, since);

    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(row).toEqual({ high: 199.6, low: 124.2, sessions: 251, averageVolume: 6.1e7 });
    const { text, values } = lastSql();
    const flat = text.replace(/\s+/g, ' ');
    expect(flat).toContain('FROM candles_1d');
    expect(flat).toContain('max(high) AS "high"');
    expect(flat).toContain('min(low) AS "low"');
    expect(flat).toContain('count(*)::int AS "sessions"');
    expect(values).toEqual([7, '2025-12-01T15:00:00.000Z', 30, 30]);
  });

  it('el volumen medio es solo de las últimas 30 sesiones y nulo si todas valen 0', async () => {
    const { repository, lastSql } = createRepository([]);

    await repository.findStats(7, since);

    const flat = lastSql().text.replace(/\s+/g, ' ');
    expect(flat).toContain('ROW_NUMBER'.toLowerCase() + '() OVER (ORDER BY time DESC)');
    expect(flat).toContain('WHEN max(volume) FILTER (WHERE session_rank <= $3) > 0');
    expect(flat).toContain('THEN avg(volume) FILTER (WHERE session_rank <= $4)');
  });

  it('sin filas devuelve unas estadísticas vacías, sin lanzar', async () => {
    const { repository } = createRepository([]);

    await expect(repository.findStats(7, since)).resolves.toEqual({
      high: null,
      low: null,
      sessions: 0,
      averageVolume: null,
    });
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

describe('InstrumentsRepository.findCandles: vela diaria provisional', () => {
  const dailyPlan = {
    kind: 'direct',
    source: 'candles_1d',
    provisionalTimezone: 'America/New_York',
  } as const;

  const sqlOf = async (params: Parameters<InstrumentsRepository['findCandles']>[0]) => {
    const { repository, lastSql } = createRepository();
    await repository.findCandles(params);
    const { text, values } = lastSql();
    return { flat: text.replace(/\s+/g, ' '), values };
  };

  it('1d con provisional: une candles_1d con las velas de 1 minuto agregadas por sesión', async () => {
    const { flat, values } = await sqlOf({ instrumentId: 7, plan: dailyPlan, limit: 5 });

    expect(flat).toContain(') AS daily_candles');
    expect(flat).toContain('FROM candles_1d d WHERE d.instrument_id = $1 UNION ALL');
    expect(flat).toContain('first(m.open, m.time) AS open');
    expect(flat).toContain('max(m.high) AS high');
    expect(flat).toContain('min(m.low) AS low');
    expect(flat).toContain('last(m.close, m.time) AS close');
    expect(flat).toContain('sum(m.volume) AS volume');
    expect(flat).toContain('FROM candles_1m c');
    expect(flat).toContain('GROUP BY m.session_date');
    // El id del instrumento, la zona de la sesión y el límite, todos como parámetros.
    expect(values).toContain('America/New_York');
    expect(values.filter((value) => value === 7).length).toBeGreaterThanOrEqual(5);
    expect(values.at(-1)).toBe(5);
  });

  it('la fecha de la sesión sale de la zona indicada y el time es la medianoche UTC de esa fecha', async () => {
    const { flat } = await sqlOf({ instrumentId: 7, plan: dailyPlan, limit: 5 });

    expect(flat).toMatch(/\(c\.time AT TIME ZONE \$\d+::text\)::date AS session_date/);
    expect(flat).toContain("(m.session_date::timestamp AT TIME ZONE 'UTC') AS session_time");
  });

  it('solo añade las sesiones POSTERIORES a la última vela diaria, y solo lee las velas de 1 minuto posteriores', async () => {
    const { flat } = await sqlOf({ instrumentId: 7, plan: dailyPlan, limit: 5 });

    expect(flat).toMatch(
      /WHERE p\.session_time > \(SELECT max\(time\) FROM candles_1d WHERE instrument_id = \$\d+\)/,
    );
    expect(flat).toMatch(
      /AND c\.time >= \(SELECT max\(time\) FROM candles_1d WHERE instrument_id = \$\d+\) \+ INTERVAL '24 hours'/,
    );
  });

  it('el límite y el rango se aplican por fuera, sobre la unión', async () => {
    const { flat, values } = await sqlOf({
      instrumentId: 7,
      plan: dailyPlan,
      from: new Date('2026-07-01T00:00:00.000Z'),
      to: new Date('2026-07-14T00:00:00.000Z'),
      limit: 1,
    });

    expect(flat).toMatch(
      /\) AS daily_candles WHERE instrument_id = \$\d+ AND time >= \$\d+::timestamptz AND time <= \$\d+::timestamptz ORDER BY time DESC LIMIT \$\d+/,
    );
    expect(values).toContain('2026-07-01T00:00:00.000Z');
    expect(values).toContain('2026-07-14T00:00:00.000Z');
  });

  it('1w y 1M agregan sobre la MISMA fuente (tabla derivada), sin duplicar la lógica', async () => {
    const { flat, values } = await sqlOf({
      instrumentId: 7,
      plan: {
        kind: 'bucket',
        source: 'candles_1d',
        width: '1 week',
        timezone: 'UTC',
        origin: UTC_ORIGIN,
        provisionalTimezone: 'UTC',
      },
      limit: 10,
    });

    expect(flat).toContain('FROM ( SELECT d.instrument_id, d.time');
    expect(flat).toContain(') AS daily_candles WHERE instrument_id');
    expect(flat).toContain('first(open, time) AS open');
    expect(values).toContain('1 week');
    expect(flat.match(/UNION ALL/g)).toHaveLength(1);
  });

  it('sin provisionalTimezone (ETF irlandeses) lee solo candles_1d, como antes', async () => {
    const { flat } = await sqlOf({
      instrumentId: 7,
      plan: { kind: 'direct', source: 'candles_1d' },
      limit: 5,
    });

    expect(flat).toContain('FROM candles_1d WHERE instrument_id = $1');
    expect(flat).not.toContain('UNION ALL');
    expect(flat).not.toContain('candles_1m');
    expect(flat).not.toContain('daily_candles');
  });

  it('las velas de 1 minuto directas no usan la unión con la provisional', async () => {
    const { flat } = await sqlOf({
      instrumentId: 7,
      plan: { kind: 'direct', source: 'candles_1m' },
      limit: 5,
    });

    expect(flat).toContain('FROM candles_1m WHERE instrument_id = $1');
    expect(flat).not.toContain('UNION ALL');
  });
});
