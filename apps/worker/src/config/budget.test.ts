import { DEFAULT_TRACKED_SYMBOLS } from '@invertir/market-data';
import { describe, expect, it } from 'vitest';

import { DEFAULT_INTERVALS } from './env.schema';
import { estimateTwelveDataBudget } from './budget';

const FREE_PLAN = { creditsPerMinute: 8, creditsPerDay: 800 };

describe('estimateTwelveDataBudget', () => {
  it('la lista por defecto con los intervalos del plan gratuito cabe en 800 créditos al día', () => {
    const estimate = estimateTwelveDataBudget({
      symbols: DEFAULT_TRACKED_SYMBOLS,
      quotePollIntervalSeconds: DEFAULT_INTERVALS.real.quotePollSeconds,
      intradaySyncIntervalSeconds: DEFAULT_INTERVALS.real.intradaySyncSeconds,
      ...FREE_PLAN,
    });

    // 11 acciones y ETF x (26 sondeos + 1 pasada final) + 2 pares x 96 = 489
    expect(estimate.quotes).toBe(489);
    // 11 x (7 + 1) + 2 x 24 = 136
    expect(estimate.intraday).toBe(136);
    expect(estimate.daily).toBe(13);
    expect(estimate.total).toBe(638);
    expect(estimate.backfillOnce).toBe(26);
    expect(estimate.total + estimate.backfillOnce).toBeLessThanOrEqual(FREE_PLAN.creditsPerDay);
    expect(estimate.warnings).toEqual([]);
  });

  it('la pasada final de cotizaciones tras el cierre cuesta 1 crédito por acción o ETF y día', () => {
    const base = {
      quotePollIntervalSeconds: 900,
      intradaySyncIntervalSeconds: 3600,
      ...FREE_PLAN,
    };

    const stocksOnly = estimateTwelveDataBudget({ ...base, symbols: ['AAPL', 'MSFT', 'SPY'] });
    const pairsOnly = estimateTwelveDataBudget({ ...base, symbols: ['EUR/USD', 'BTC/USD'] });

    // 3 x (26 sondeos + 1 pasada final); las divisas y la cripto no tienen pasada final.
    expect(stocksOnly.quotes).toBe(81);
    expect(pairsOnly.quotes).toBe(192);
  });

  it('ignora los ETF irlandeses: no gastan créditos de Twelve Data', () => {
    const withIrish = estimateTwelveDataBudget({
      symbols: [...DEFAULT_TRACKED_SYMBOLS, 'CSPX.L', 'EXUS.DE'],
      quotePollIntervalSeconds: 900,
      intradaySyncIntervalSeconds: 3600,
      ...FREE_PLAN,
    });

    expect(withIrish.total).toBe(638);
  });

  it('avisa si el sondeo es demasiado frecuente para el plan', () => {
    const estimate = estimateTwelveDataBudget({
      symbols: DEFAULT_TRACKED_SYMBOLS,
      quotePollIntervalSeconds: 60,
      intradaySyncIntervalSeconds: 3600,
      ...FREE_PLAN,
    });

    expect(estimate.total).toBeGreaterThan(FREE_PLAN.creditsPerDay);
    expect(estimate.warnings.join(' ')).toContain('QUOTE_POLL_INTERVAL_SECONDS');
  });

  it('avisa si un sondeo tarda más que su intervalo por el límite por minuto', () => {
    const estimate = estimateTwelveDataBudget({
      symbols: DEFAULT_TRACKED_SYMBOLS,
      quotePollIntervalSeconds: 90,
      intradaySyncIntervalSeconds: 86_400,
      ...FREE_PLAN,
    });

    // 13 símbolos con 8 créditos por minuto: 2 minutos por sondeo
    expect(estimate.pollDurationSeconds).toBe(120);
    expect(estimate.warnings.some((w) => w.includes('se encolarán'))).toBe(true);
  });

  it('sin símbolos no gasta nada', () => {
    const estimate = estimateTwelveDataBudget({
      symbols: [],
      quotePollIntervalSeconds: 900,
      intradaySyncIntervalSeconds: 3600,
      ...FREE_PLAN,
    });

    expect(estimate.total).toBe(0);
    expect(estimate.warnings).toEqual([]);
  });
  it('cada par de divisas solo diario cuesta 1 crédito al día y 1 en el backfill, sin sondeos', () => {
    const base = {
      symbols: ['AAPL', 'MSFT'],
      quotePollIntervalSeconds: 900,
      intradaySyncIntervalSeconds: 3600,
      ...FREE_PLAN,
    };

    const without = estimateTwelveDataBudget(base);
    const withPairs = estimateTwelveDataBudget({
      ...base,
      dailyOnlySymbols: ['USD/MXN', 'GBP/USD'],
    });

    expect(withPairs.quotes).toBe(without.quotes);
    expect(withPairs.intraday).toBe(without.intraday);
    expect(withPairs.daily).toBe(without.daily + 2);
    expect(withPairs.total).toBe(without.total + 2);
    // Solo la vela 1d: 1 crédito por par, frente a los 2 de un seguido.
    expect(withPairs.backfillOnce).toBe(without.backfillOnce + 2);
  });

  it('un par solo diario que ya se sigue del todo, o repetido, no se cuenta dos veces', () => {
    const base = {
      symbols: ['AAPL', 'EUR/USD'],
      quotePollIntervalSeconds: 900,
      intradaySyncIntervalSeconds: 3600,
      ...FREE_PLAN,
    };

    const estimate = estimateTwelveDataBudget({
      ...base,
      dailyOnlySymbols: ['EUR/USD', 'USD/MXN', 'USD/MXN'],
    });

    expect(estimate.daily).toBe(3);
  });

  it('seguir un par las 24 horas cuesta unos 121 créditos al día; solo diario, 1', () => {
    const common = {
      quotePollIntervalSeconds: 900,
      intradaySyncIntervalSeconds: 3600,
      ...FREE_PLAN,
    };

    const followed = estimateTwelveDataBudget({ ...common, symbols: ['USD/MXN'] });
    const dailyOnly = estimateTwelveDataBudget({
      ...common,
      symbols: [],
      dailyOnlySymbols: ['USD/MXN'],
    });

    // 96 sondeos + 24 pasadas de intradía + 1 diaria.
    expect(followed.total).toBe(121);
    expect(dailyOnly.total).toBe(1);
  });
});
