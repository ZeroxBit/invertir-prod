import { rsi, sma } from '@invertir/indicators';
import { TECHNICAL_MAX_CANDLES, type AlertCondition, type AlertSmaPeriod } from '@invertir/shared';
import { describe, expect, it } from 'vitest';

import { closesNeeded, observeAlert, type DailyClose, type ObserveInput } from '../src';
import { aaplCloses, reference } from './fixtures';

const SESSION = '2026-12-07';

/**
 * Media móvil con un periodo corto, para poder calcular las cuentas a mano. La función acepta
 * cualquier periodo entero aunque la API solo admita 20, 50, 100 y 200.
 */
function shortSma(direction: 'above' | 'below', period: number): AlertCondition {
  return { kind: 'sma', direction, period: period as AlertSmaPeriod };
}

/** Entrada sin cierres (para las alertas de precio y de cambio %). */
function quote(price: number, changePercent = 0): ObserveInput {
  return { price, changePercent, sessionDate: SESSION, closes: [] };
}

describe('observeAlert: precio', () => {
  const above: AlertCondition = { kind: 'price', direction: 'above', threshold: '200' };
  const below: AlertCondition = { kind: 'price', direction: 'below', threshold: '200' };

  it('el valor es el precio y no hay referencia', () => {
    expect(observeAlert(above, quote(205))).toEqual({ value: 205, reference: null, met: true });
  });

  it('por encima: se cumple con >=', () => {
    expect(observeAlert(above, quote(200.01))!.met).toBe(true);
    expect(observeAlert(above, quote(200))!.met).toBe(true);
    expect(observeAlert(above, quote(199.99))!.met).toBe(false);
  });

  it('por debajo: se cumple con <=', () => {
    expect(observeAlert(below, quote(199.99))!.met).toBe(true);
    expect(observeAlert(below, quote(200))!.met).toBe(true);
    expect(observeAlert(below, quote(200.01))!.met).toBe(false);
  });

  it('entiende los umbrales con decimales', () => {
    const condition: AlertCondition = { kind: 'price', direction: 'above', threshold: '0.0001' };
    expect(observeAlert(condition, quote(0.0001))!.met).toBe(true);
    expect(observeAlert(condition, quote(0.00009))!.met).toBe(false);
  });
});

describe('observeAlert: cambio % del día', () => {
  const above: AlertCondition = { kind: 'change_percent', direction: 'above', threshold: '3' };
  const below: AlertCondition = { kind: 'change_percent', direction: 'below', threshold: '-3' };

  it('el valor está en puntos: 3,2 es un 3,2 %, igual que el umbral "3"', () => {
    expect(observeAlert(above, quote(100, 3.2))).toEqual({
      value: 3.2,
      reference: null,
      met: true,
    });
    expect(observeAlert(above, quote(100, 2.9))!.met).toBe(false);
  });

  it('por encima: >= (el umbral exacto se cumple)', () => {
    expect(observeAlert(above, quote(100, 3))!.met).toBe(true);
  });

  it('por debajo: el umbral lleva signo y se cumple con <=', () => {
    expect(observeAlert(below, quote(100, -3.2))).toEqual({
      value: -3.2,
      reference: null,
      met: true,
    });
    expect(observeAlert(below, quote(100, -3))!.met).toBe(true);
    expect(observeAlert(below, quote(100, -2.9))!.met).toBe(false);
    expect(observeAlert(below, quote(100, 5))!.met).toBe(false);
  });

  it('no usa el precio', () => {
    expect(observeAlert(above, { ...quote(Number.NaN, 4) })!.met).toBe(true);
  });
});

describe('observeAlert: valores no finitos o ilegibles', () => {
  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
    'precio %s: null',
    (price) => {
      expect(
        observeAlert({ kind: 'price', direction: 'above', threshold: '1' }, quote(price)),
      ).toBeNull();
      expect(
        observeAlert({ kind: 'sma', direction: 'above', period: 20 }, quote(price)),
      ).toBeNull();
      expect(
        observeAlert({ kind: 'rsi', direction: 'above', threshold: '70' }, quote(price)),
      ).toBeNull();
    },
  );

  it('cambio % no finito: null', () => {
    expect(
      observeAlert(
        { kind: 'change_percent', direction: 'above', threshold: '3' },
        quote(1, Number.NaN),
      ),
    ).toBeNull();
  });

  it('umbral que no es un número: null', () => {
    for (const threshold of ['', ' ', 'abc', 'NaN', 'Infinity']) {
      expect(observeAlert({ kind: 'price', direction: 'above', threshold }, quote(1))).toBeNull();
      expect(
        observeAlert({ kind: 'change_percent', direction: 'above', threshold }, quote(1, 5)),
      ).toBeNull();
    }
  });
});

describe('observeAlert: media móvil', () => {
  const closes: DailyClose[] = [1, 2, 3, 4, 5].map((close, i) => ({
    date: `2026-12-0${i + 1}`,
    close,
  }));

  it('el valor es el precio y la referencia la media, con la cotización como vela en curso', () => {
    // sesión posterior: la vela nueva es 10 y la media de las 3 últimas es (4 + 5 + 10) / 3
    const observed = observeAlert(shortSma('above', 3), {
      price: 10,
      changePercent: 0,
      sessionDate: '2026-12-06',
      closes,
    })!;
    expect(observed.value).toBe(10);
    expect(observed.reference).toBeCloseTo(19 / 3, 12);
    expect(observed.met).toBe(true);
  });

  it('si la última vela es de la sesión, el precio sustituye a su cierre', () => {
    const observed = observeAlert(shortSma('above', 3), {
      price: 8,
      changePercent: 0,
      sessionDate: '2026-12-05',
      closes,
    })!;
    expect(observed.reference).toBeCloseTo((3 + 4 + 8) / 3, 12);
  });

  it('con una cotización vieja usa los cierres tal cual', () => {
    const observed = observeAlert(shortSma('above', 3), {
      price: 100,
      changePercent: 0,
      sessionDate: '2026-12-01',
      closes,
    })!;
    expect(observed.reference).toBeCloseTo((3 + 4 + 5) / 3, 12);
  });

  it('usa > y < estrictos: con el precio igual a la media no se cumple ninguna dirección', () => {
    const flat: DailyClose[] = [4, 4, 4].map((close, i) => ({ date: `2026-12-0${i + 1}`, close }));
    const equal: ObserveInput = {
      price: 4,
      changePercent: 0,
      sessionDate: '2026-12-04',
      closes: flat,
    };
    expect(observeAlert(shortSma('above', 3), equal)).toEqual({
      value: 4,
      reference: 4,
      met: false,
    });
    expect(observeAlert(shortSma('below', 3), equal)!.met).toBe(false);
  });

  it('por encima y por debajo de la media', () => {
    // las 3 últimas: 4, 5 y la cotización (4): media 4,333
    const input: ObserveInput = { price: 4, changePercent: 0, sessionDate: '2026-12-06', closes };
    expect(observeAlert(shortSma('below', 3), input)!.met).toBe(true);
    expect(observeAlert(shortSma('above', 3), input)!.met).toBe(false);
  });

  it('sin cierres suficientes, null', () => {
    const condition: AlertCondition = { kind: 'sma', direction: 'above', period: 20 };
    expect(observeAlert(condition, { ...quote(10), closes })).toBeNull();
    expect(observeAlert(condition, quote(10))).toBeNull();
  });

  it('con justo los cierres que pide closesNeeded menos uno y la cotización nueva, sí hay media', () => {
    const condition: AlertCondition = shortSma('above', 5);
    expect(closesNeeded(condition)).toBe(5);
    const observed = observeAlert(condition, {
      price: 6,
      changePercent: 0,
      sessionDate: '2026-12-06',
      closes: closes.slice(1), // 4 cierres + la cotización = 5
    });
    expect(observed!.reference).toBeCloseTo((2 + 3 + 4 + 5 + 6) / 5, 12);
  });
});

describe('observeAlert: RSI', () => {
  it('sin cierres suficientes (hacen falta 14 variaciones), null', () => {
    const closes = Array.from({ length: 10 }, (_, i) => ({
      date: `2026-11-${10 + i}`,
      close: 100 + i,
    }));
    expect(
      observeAlert(
        { kind: 'rsi', direction: 'above', threshold: '70' },
        { price: 111, changePercent: 0, sessionDate: SESSION, closes },
      ),
    ).toBeNull();
  });

  it('una serie solo creciente da RSI 100 y se cumple por encima de 70', () => {
    const closes = Array.from({ length: 30 }, (_, i) => ({
      date: `2026-11-${String(i + 1).padStart(2, '0')}`,
      close: 100 + i,
    }));
    const observed = observeAlert(
      { kind: 'rsi', direction: 'above', threshold: '70' },
      { price: 131, changePercent: 0, sessionDate: SESSION, closes },
    );
    expect(observed).toEqual({ value: 100, reference: null, met: true });
  });

  it('por debajo: se cumple con <= el nivel', () => {
    const closes = Array.from({ length: 30 }, (_, i) => ({
      date: `2026-11-${String(i + 1).padStart(2, '0')}`,
      close: 200 - i,
    }));
    const observed = observeAlert(
      { kind: 'rsi', direction: 'below', threshold: '30' },
      { price: 169, changePercent: 0, sessionDate: SESSION, closes },
    );
    expect(observed).toEqual({ value: 0, reference: null, met: true });
  });

  describe('contra los valores de referencia de @invertir/indicators (AAPL diario)', () => {
    const all = aaplCloses();
    const last = all[all.length - 1]!;
    const previous = all.slice(0, -1);

    it('coincide con rsi(close, 14) de las últimas 300 velas, las de la página de análisis técnico', () => {
      const window = all.slice(-TECHNICAL_MAX_CANDLES).map((c) => c.close);
      const expected = rsi(window, 14).at(-1)!;
      const observed = observeAlert(
        { kind: 'rsi', direction: 'above', threshold: '50' },
        { price: last.close, changePercent: 0, sessionDate: last.date, closes: all },
      )!;
      expect(observed.value).toBe(expected);
      expect(observed.met).toBe(expected >= 50);
    });

    it('coincide con el RSI(14) de Twelve Data en las últimas 30 sesiones', () => {
      // el error observado es de ~8e-6 (el redondeo de las cadenas de Twelve Data); 5e-5 deja margen
      const twelveData = reference('rsi_14', 'rsi');
      for (let skipped = 0; skipped < 30; skipped++) {
        const session = all.slice(0, all.length - skipped);
        const { date, close } = session[session.length - 1]!;
        const observed = observeAlert(
          { kind: 'rsi', direction: 'above', threshold: '50' },
          { price: close, changePercent: 0, sessionDate: date, closes: session },
        )!;
        expect(Math.abs(observed.value - twelveData.get(date)!)).toBeLessThan(5e-5);
      }
    });

    it('usa solo las últimas 300 velas aunque se pasen más', () => {
      const condition: AlertCondition = { kind: 'rsi', direction: 'above', threshold: '70' };
      const full = observeAlert(condition, {
        price: last.close,
        changePercent: 0,
        sessionDate: last.date,
        closes: all,
      })!;
      const trimmed = observeAlert(condition, {
        price: last.close,
        changePercent: 0,
        sessionDate: last.date,
        closes: all.slice(-closesNeeded(condition)),
      })!;
      expect(trimmed.value).toBe(full.value);
    });

    it('con los cierres guardados hasta ayer y la cotización de hoy da lo mismo que con la vela ya guardada', () => {
      const condition: AlertCondition = { kind: 'rsi', direction: 'below', threshold: '30' };
      const stored = observeAlert(condition, {
        price: last.close,
        changePercent: 0,
        sessionDate: last.date,
        closes: all,
      })!;
      const live = observeAlert(condition, {
        price: last.close,
        changePercent: 0,
        sessionDate: last.date,
        closes: previous,
      })!;
      expect(live.value).toBe(stored.value);
    });

    it('un precio nuevo cambia el RSI', () => {
      const condition: AlertCondition = { kind: 'rsi', direction: 'above', threshold: '70' };
      const base = { changePercent: 0, sessionDate: last.date, closes: previous };
      const calm = observeAlert(condition, { ...base, price: last.close })!;
      const surge = observeAlert(condition, { ...base, price: last.close * 1.2 })!;
      expect(surge.value).toBeGreaterThan(calm.value);
    });

    it.each([20, 50, 100, 200] as const)('SMA(%i): la media de los últimos cierres', (period) => {
      const condition: AlertCondition = { kind: 'sma', direction: 'above', period };
      const observed = observeAlert(condition, {
        price: last.close,
        changePercent: 0,
        sessionDate: last.date,
        closes: all.slice(-closesNeeded(condition)),
      })!;
      const window = all.slice(-period).map((c) => c.close);
      expect(observed.value).toBe(last.close);
      expect(observed.reference).toBeCloseTo(window.reduce((a, b) => a + b, 0) / period, 9);
      expect(observed.reference).toBeCloseTo(
        sma(
          all.map((c) => c.close),
          period,
        ).at(-1)!,
        9,
      );
      expect(observed.met).toBe(last.close > observed.reference!);
    });

    it('SMA(20) coincide con el SMA(20) de Twelve Data (la última sesión)', () => {
      const twelveData = reference('sma_20', 'sma').get(last.date)!;
      const observed = observeAlert(
        { kind: 'sma', direction: 'above', period: 20 },
        {
          price: last.close,
          changePercent: 0,
          sessionDate: last.date,
          closes: previous.slice(-20),
        },
      )!;
      expect(Math.abs(observed.reference! - twelveData)).toBeLessThan(5e-5);
    });
  });
});
