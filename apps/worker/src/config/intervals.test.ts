import { DEFAULT_TRACKED_SYMBOLS } from '@invertir/market-data';
import { describe, expect, it } from 'vitest';

import {
  BUDGET_SHARE,
  INTRADAY_INTERVAL_LADDER,
  QUOTE_INTERVAL_LADDER,
  chooseIntervals,
  readCreditLimits,
  twelveDataSymbols,
} from './intervals';

const FREE_PLAN = { creditsPerMinute: 8, creditsPerDay: 800 };

/** Los 13 de la lista por defecto más `extra` acciones inventadas. */
const symbolsWith = (extra: number) => [
  ...DEFAULT_TRACKED_SYMBOLS,
  ...Array.from({ length: extra }, (_, i) => `FAV${i}`),
];

const choose = (
  symbols: readonly string[],
  minimums: { quote?: number; intraday?: number } = {},
  limits = FREE_PLAN,
  dailyOnlySymbols: readonly string[] = [],
) =>
  chooseIntervals({
    symbols,
    dailyOnlySymbols,
    minQuoteSeconds: minimums.quote ?? 900,
    minIntradaySeconds: minimums.intraday ?? 3600,
    ...limits,
  });

describe('escaleras de intervalos', () => {
  it('son las del plan, de menor a mayor', () => {
    expect(QUOTE_INTERVAL_LADDER).toEqual([900, 1200, 1800, 2700, 3600, 5400, 7200]);
    expect(INTRADAY_INTERVAL_LADDER).toEqual([3600, 7200, 10_800, 21_600]);
  });
});

describe('chooseIntervals', () => {
  it('los pares de divisas solo diarios suman su crédito diario al total, sin cambiar los intervalos', () => {
    const result = choose(symbolsWith(0), {}, FREE_PLAN, ['USD/MXN', 'EUR/USD', 'GBP/USD']);

    expect(result).toMatchObject({ quoteSeconds: 900, intradaySeconds: 3600, fits: true });
    // 638 de los 13 seguidos + 3 pares solo diarios (EUR/USD ya está en la lista por defecto).
    expect(result.estimate.total).toBe(640);
    expect(result.estimate.daily).toBe(15);
  });

  it('un par más puede ser el que hace subir el intervalo si el presupuesto va justo', () => {
    // Con 6 favoritos más el plan va justo; el crédito de cada par solo diario cuenta.
    const without = choose(symbolsWith(4));
    const withPairs = choose(symbolsWith(4), {}, FREE_PLAN, ['USD/MXN', 'GBP/USD']);

    expect(withPairs.estimate.total).toBe(without.estimate.total + 2);
    expect(withPairs.quoteSeconds).toBeGreaterThanOrEqual(without.quoteSeconds);
  });

  it('13 seguidos (la lista por defecto): 900 s y 3600 s, 638 créditos', () => {
    const result = choose(symbolsWith(0));

    expect(result).toMatchObject({ quoteSeconds: 900, intradaySeconds: 3600, fits: true });
    expect(result.estimate.total).toBe(638);
    expect(result.budget).toBe(720);
  });

  it('con 2 favoritos más todavía caben los intervalos mínimos', () => {
    const result = choose(symbolsWith(2));

    expect(result).toMatchObject({ quoteSeconds: 900, intradaySeconds: 3600 });
    expect(result.estimate.total).toBeLessThanOrEqual(720);
  });

  it('con 5 favoritos más se alarga un peldaño el sondeo de cotizaciones', () => {
    const result = choose(symbolsWith(5));

    expect(result).toMatchObject({ quoteSeconds: 1200, intradaySeconds: 3600, fits: true });
  });

  it('los intervalos elegidos son peldaños de las escaleras y caben en el 90 % del cupo', () => {
    const result = choose(symbolsWith(30));

    expect(result.fits).toBe(true);
    expect(result.quoteSeconds).toBeGreaterThan(900);
    expect(result.estimate.total).toBeLessThanOrEqual(800 * BUDGET_SHARE);
    expect(QUOTE_INTERVAL_LADDER).toContain(result.quoteSeconds);
    expect(INTRADAY_INTERVAL_LADDER).toContain(result.intradaySeconds);
  });

  it('43 seguidos (13 por defecto y 30 favoritos): 5400 s de cotizaciones y 3600 s de intradía', () => {
    const result = choose(symbolsWith(30));

    expect(result).toMatchObject({ quoteSeconds: 5400, intradaySeconds: 3600, fits: true });
    expect(result.estimate.total).toBe(697);
  });

  it('alarga primero las cotizaciones y el intradía solo cuando ni con 7200 s caben', () => {
    // Con 53 seguidos ni (7200, 3600) cabe: hay que alargar también el intradía.
    expect(choose(symbolsWith(30))).toMatchObject({ quoteSeconds: 5400, intradaySeconds: 3600 });
    expect(choose(symbolsWith(40))).toMatchObject({ quoteSeconds: 7200, intradaySeconds: 7200 });
    expect(choose(symbolsWith(50))).toMatchObject({ quoteSeconds: 7200, intradaySeconds: 10_800 });
    expect(choose(symbolsWith(60))).toMatchObject({ quoteSeconds: 7200, intradaySeconds: 21_600 });
  });

  it('la estimación (incluida la pasada final) no pasa del 90 % con ninguna cantidad de seguidos que quepa', () => {
    for (let extra = 0; extra <= 60; extra++) {
      const result = choose(symbolsWith(extra));
      if (result.fits) expect(result.estimate.total).toBeLessThanOrEqual(720);
    }
  });

  it('añadir seguidos nunca acorta ningún intervalo', () => {
    let previous = { quote: 0, intraday: 0 };
    for (let extra = 0; extra <= 80; extra++) {
      const { quoteSeconds, intradaySeconds } = choose(symbolsWith(extra));
      expect(quoteSeconds).toBeGreaterThanOrEqual(previous.quote);
      expect(intradaySeconds).toBeGreaterThanOrEqual(previous.intraday);
      previous = { quote: quoteSeconds, intraday: intradaySeconds };
    }
  });

  it('sin solución: usa los máximos de las escaleras y lo indica con fits=false', () => {
    const result = choose(symbolsWith(100));

    expect(result).toMatchObject({ quoteSeconds: 7200, intradaySeconds: 21_600, fits: false });
    expect(result.estimate.total).toBeGreaterThan(720);
  });

  describe('valores explícitos como mínimo', () => {
    it('se respetan si caben, aunque sean más cortos que la escalera', () => {
      const result = choose(['AAPL', 'MSFT'], { quote: 300, intraday: 600 });

      expect(result).toMatchObject({ quoteSeconds: 300, intradaySeconds: 600, fits: true });
    });

    it('se respetan si son más largos que el mínimo de la escalera', () => {
      const result = choose(symbolsWith(0), { quote: 1800, intraday: 7200 });

      expect(result).toMatchObject({ quoteSeconds: 1800, intradaySeconds: 7200 });
    });

    it('se suben (a un peldaño de la escalera) si no caben', () => {
      // 300 s con 13 símbolos gastaría muchísimo: sube hasta que quepa
      const result = choose(symbolsWith(0), { quote: 300 });

      expect(result.quoteSeconds).toBeGreaterThan(300);
      expect(QUOTE_INTERVAL_LADDER).toContain(result.quoteSeconds);
      expect(result.estimate.total).toBeLessThanOrEqual(720);
    });

    it('un mínimo fuera de la escalera sigue siendo el valor de partida', () => {
      const result = choose(['AAPL'], { quote: 1000 });

      expect(result.quoteSeconds).toBe(1000);
    });

    it('un mínimo mayor que el máximo de la escalera se usa tal cual', () => {
      const result = choose(symbolsWith(100), { quote: 9000 });

      expect(result.quoteSeconds).toBe(9000);
    });
  });

  it('los ETF irlandeses no cuentan: no gastan créditos de Twelve Data', () => {
    const withIrish = choose(twelveDataSymbols([...symbolsWith(0), 'CSPX.L', 'SXR8.DE']));

    expect(withIrish.estimate.total).toBe(638);
  });

  it('un cupo mayor admite más seguidos con los intervalos mínimos', () => {
    const result = choose(symbolsWith(30), {}, { creditsPerMinute: 55, creditsPerDay: 8000 });

    expect(result).toMatchObject({ quoteSeconds: 900, intradaySeconds: 3600 });
    expect(result.budget).toBe(7200);
  });
});

describe('readCreditLimits', () => {
  it('usa los valores del plan gratuito por defecto', () => {
    expect(readCreditLimits({})).toEqual({ creditsPerMinute: 8, creditsPerDay: 800 });
  });

  it('lee las variables de entorno y descarta las inválidas', () => {
    expect(
      readCreditLimits({ TWELVE_DATA_CREDITS_PER_MINUTE: '55', TWELVE_DATA_CREDITS_PER_DAY: 'x' }),
    ).toEqual({ creditsPerMinute: 55, creditsPerDay: 800 });
  });
});
