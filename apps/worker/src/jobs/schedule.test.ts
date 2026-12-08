import { describe, expect, it } from 'vitest';

import { buildSchedulers, DAILY_SYNC_SCHEDULERS, lastScheduledRun } from './schedule';

describe('buildSchedulers', () => {
  const schedulers = buildSchedulers({
    quotePollIntervalSeconds: 900,
    intradaySyncIntervalSeconds: 3600,
  });
  const byId = (id: string) => schedulers.find((s) => s.id === id);

  it('define los cinco jobs periódicos con ids únicos', () => {
    expect(schedulers.map((s) => s.id)).toEqual([
      'catalog-sync',
      'quotes-poll',
      'intraday-sync',
      'daily-sync-markets',
      'daily-sync-irish',
    ]);
  });

  it('catalog-sync: cada día a las 06:00 UTC', () => {
    expect(byId('catalog-sync')).toMatchObject({
      name: 'catalog-sync',
      repeat: { pattern: '0 6 * * *', tz: 'UTC' },
    });
  });

  it('quotes-poll e intraday-sync: por intervalo, en milisegundos', () => {
    expect(byId('quotes-poll')).toMatchObject({ name: 'quotes-poll', repeat: { every: 900_000 } });
    expect(byId('intraday-sync')).toMatchObject({
      name: 'intraday-sync',
      repeat: { every: 3_600_000 },
    });
  });

  it('daily-sync: mercados a las 22:15 UTC y ETF irlandeses a las 07:00 UTC', () => {
    expect(byId('daily-sync-markets')).toMatchObject({
      name: 'daily-sync',
      repeat: { pattern: '15 22 * * *', tz: 'UTC' },
      data: { scope: 'markets' },
    });
    expect(byId('daily-sync-irish')).toMatchObject({
      name: 'daily-sync',
      repeat: { pattern: '0 7 * * *', tz: 'UTC' },
      data: { scope: 'irish' },
    });
  });

  it('usa los intervalos de la configuración', () => {
    const mock = buildSchedulers({ quotePollIntervalSeconds: 10, intradaySyncIntervalSeconds: 60 });

    expect(mock.find((s) => s.id === 'quotes-poll')?.repeat.every).toBe(10_000);
    expect(mock.find((s) => s.id === 'intraday-sync')?.repeat.every).toBe(60_000);
  });
});

describe('DAILY_SYNC_SCHEDULERS', () => {
  it('buildSchedulers registra exactamente las definiciones que usa la recuperación', () => {
    const schedulers = buildSchedulers({
      quotePollIntervalSeconds: 900,
      intradaySyncIntervalSeconds: 3600,
    });

    expect(schedulers.find((s) => s.id === 'daily-sync-markets')).toBe(
      DAILY_SYNC_SCHEDULERS.markets,
    );
    expect(schedulers.find((s) => s.id === 'daily-sync-irish')).toBe(DAILY_SYNC_SCHEDULERS.irish);
  });
});

/** 2026-12-04 es viernes; 2026-12-05, sábado; 2026-12-06, domingo; 2026-12-07, lunes. */
describe('lastScheduledRun', () => {
  const markets = DAILY_SYNC_SCHEDULERS.markets.repeat;
  const at = (iso: string) => new Date(iso);

  it('antes de las 22:15 UTC la última hora programada es la de ayer', () => {
    expect(lastScheduledRun(markets, at('2026-12-07T22:10:00Z'))).toEqual(
      at('2026-12-06T22:15:00Z'),
    );
  });

  it('después de las 22:15 UTC es la de hoy', () => {
    expect(lastScheduledRun(markets, at('2026-12-07T22:20:00Z'))).toEqual(
      at('2026-12-07T22:15:00Z'),
    );
  });

  it('justo a las 22:15:00 ya cuenta como pasada', () => {
    expect(lastScheduledRun(markets, at('2026-12-07T22:15:00Z'))).toEqual(
      at('2026-12-07T22:15:00Z'),
    );
  });

  it('el scheduler corre también sábados y domingos: un domingo por la mañana la última es la del sábado', () => {
    expect(lastScheduledRun(markets, at('2026-12-06T09:00:00Z'))).toEqual(
      at('2026-12-05T22:15:00Z'),
    );
    expect(lastScheduledRun(markets, at('2026-12-05T23:00:00Z'))).toEqual(
      at('2026-12-05T22:15:00Z'),
    );
  });

  it('los ETF irlandeses usan su propio patrón (07:00 UTC)', () => {
    const irish = DAILY_SYNC_SCHEDULERS.irish.repeat;

    expect(lastScheduledRun(irish, at('2026-12-07T06:59:00Z'))).toEqual(at('2026-12-06T07:00:00Z'));
    expect(lastScheduledRun(irish, at('2026-12-07T07:01:00Z'))).toEqual(at('2026-12-07T07:00:00Z'));
  });

  it('sigue el patrón que se le da, no una hora fija: lo que cambie el scheduler cambia el resultado', () => {
    const weekdaysOnly = { pattern: '15 22 * * 1-5', tz: 'UTC' };
    const earlier = { pattern: '45 20 * * *', tz: 'UTC' };

    // Con solo días laborables, el domingo la última fue el viernes.
    expect(lastScheduledRun(weekdaysOnly, at('2026-12-06T12:00:00Z'))).toEqual(
      at('2026-12-04T22:15:00Z'),
    );
    expect(lastScheduledRun(earlier, at('2026-12-07T21:00:00Z'))).toEqual(
      at('2026-12-07T20:45:00Z'),
    );
  });

  it('respeta la zona horaria del patrón', () => {
    // 17:15 en Lima (UTC-5, sin horario de verano) son las 22:15 UTC.
    const lima = { pattern: '15 17 * * *', tz: 'America/Lima' };

    expect(lastScheduledRun(lima, at('2026-12-07T22:20:00Z'))).toEqual(at('2026-12-07T22:15:00Z'));
  });

  it('un job por intervalo (sin patrón) no tiene hora programada', () => {
    expect(lastScheduledRun({ every: 900_000 }, at('2026-12-07T22:20:00Z'))).toBeUndefined();
  });

  it('un patrón que no ha tocado en los últimos 8 días da undefined', () => {
    expect(
      lastScheduledRun({ pattern: '0 0 1 1 *', tz: 'UTC' }, at('2026-12-07T22:20:00Z')),
    ).toBeUndefined();
  });
});
