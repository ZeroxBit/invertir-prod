import { describe, expect, it } from 'vitest';

import { buildSchedulers } from './schedule';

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
