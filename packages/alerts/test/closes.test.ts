import { TECHNICAL_MAX_CANDLES, type AlertCondition } from '@invertir/shared';
import { describe, expect, it } from 'vitest';

import { closesNeeded, withCurrentSession, type DailyClose } from '../src';

describe('closesNeeded', () => {
  const cases: [AlertCondition, number][] = [
    [{ kind: 'price', direction: 'above', threshold: '100' }, 0],
    [{ kind: 'change_percent', direction: 'below', threshold: '-3' }, 0],
    [{ kind: 'sma', direction: 'above', period: 20 }, 20],
    [{ kind: 'sma', direction: 'below', period: 50 }, 50],
    [{ kind: 'sma', direction: 'above', period: 100 }, 100],
    [{ kind: 'sma', direction: 'below', period: 200 }, 200],
    [{ kind: 'rsi', direction: 'above', threshold: '70' }, TECHNICAL_MAX_CANDLES],
    [{ kind: 'rsi', direction: 'below', threshold: '30' }, 300],
  ];

  it.each(cases)('%j necesita %i cierres', (condition, expected) => {
    expect(closesNeeded(condition)).toBe(expected);
  });
});

describe('withCurrentSession', () => {
  const closes: DailyClose[] = [
    { date: '2026-12-03', close: 100 },
    { date: '2026-12-04', close: 101 },
  ];

  it('si la última vela es de esa sesión, sustituye su cierre por el precio', () => {
    expect(withCurrentSession(closes, '2026-12-04', 105)).toEqual([
      { date: '2026-12-03', close: 100 },
      { date: '2026-12-04', close: 105 },
    ]);
  });

  it('si la sesión es posterior, añade una vela', () => {
    expect(withCurrentSession(closes, '2026-12-07', 105)).toEqual([
      { date: '2026-12-03', close: 100 },
      { date: '2026-12-04', close: 101 },
      { date: '2026-12-07', close: 105 },
    ]);
  });

  it('si la sesión es anterior (cotización vieja), no cambia nada', () => {
    expect(withCurrentSession(closes, '2026-12-03', 105)).toEqual(closes);
  });

  it('no modifica la entrada', () => {
    const input = structuredClone(closes);
    const frozen = Object.freeze(input.map((entry) => Object.freeze(entry)));
    withCurrentSession(frozen, '2026-12-04', 105);
    withCurrentSession(frozen, '2026-12-07', 105);
    expect(input).toEqual(closes);
    expect(withCurrentSession(frozen, '2026-12-07', 105)).not.toBe(frozen);
  });

  it('sin cierres guardados, la cotización es la única vela', () => {
    expect(withCurrentSession([], '2026-12-07', 105)).toEqual([{ date: '2026-12-07', close: 105 }]);
  });

  it('es idempotente: aplicarla dos veces da lo mismo', () => {
    const once = withCurrentSession(closes, '2026-12-07', 105);
    expect(withCurrentSession(once, '2026-12-07', 105)).toEqual(once);
  });
});
