import { describe, expect, it } from 'vitest';

import {
  isMarketOpen,
  lastMarketClose,
  marketKindOf,
  needsFinalQuotePass,
  shouldSyncIntraday,
  startOfUtcDay,
} from './market-hours';

const at = (iso: string) => new Date(iso);

describe('marketKindOf', () => {
  it('acciones, ETF e índices siguen la sesión de EE.UU.; divisas y cripto, la suya', () => {
    expect(marketKindOf('stock')).toBe('equity');
    expect(marketKindOf('etf')).toBe('equity');
    expect(marketKindOf('index')).toBe('equity');
    expect(marketKindOf('forex')).toBe('forex');
    expect(marketKindOf('crypto')).toBe('crypto');
  });
});

describe('isMarketOpen: acciones y ETF de EE.UU.', () => {
  it('en invierno (EST, UTC-5) abre a las 14:30 UTC y cierra a las 21:00 UTC', () => {
    // lunes 2026-11-30
    expect(isMarketOpen('equity', at('2026-11-30T14:29:59Z'))).toBe(false);
    expect(isMarketOpen('equity', at('2026-11-30T14:30:00Z'))).toBe(true);
    expect(isMarketOpen('equity', at('2026-11-30T20:59:59Z'))).toBe(true);
    expect(isMarketOpen('equity', at('2026-11-30T21:00:00Z'))).toBe(false);
  });

  it('en verano (EDT, UTC-4) abre a las 13:30 UTC y cierra a las 20:00 UTC', () => {
    // viernes 2026-10-30 todavía en horario de verano
    expect(isMarketOpen('equity', at('2026-10-30T13:29:59Z'))).toBe(false);
    expect(isMarketOpen('equity', at('2026-10-30T13:30:00Z'))).toBe(true);
    expect(isMarketOpen('equity', at('2026-10-30T19:59:59Z'))).toBe(true);
    expect(isMarketOpen('equity', at('2026-10-30T20:00:00Z'))).toBe(false);
  });

  it('el cambio de horario de marzo (domingo 8) mueve la apertura una hora en UTC', () => {
    // viernes 6 (EST): la apertura es a las 14:30 UTC
    expect(isMarketOpen('equity', at('2026-03-06T13:30:00Z'))).toBe(false);
    expect(isMarketOpen('equity', at('2026-03-06T14:30:00Z'))).toBe(true);
    // lunes 9 (EDT): la apertura es a las 13:30 UTC
    expect(isMarketOpen('equity', at('2026-03-09T13:29:00Z'))).toBe(false);
    expect(isMarketOpen('equity', at('2026-03-09T13:30:00Z'))).toBe(true);
    expect(isMarketOpen('equity', at('2026-03-09T19:59:00Z'))).toBe(true);
    expect(isMarketOpen('equity', at('2026-03-09T20:00:00Z'))).toBe(false);
  });

  it('el cambio de horario de noviembre (domingo 1) devuelve la apertura a las 14:30 UTC', () => {
    // viernes 30 de octubre (EDT) y lunes 2 de noviembre (EST)
    expect(isMarketOpen('equity', at('2026-10-30T13:30:00Z'))).toBe(true);
    expect(isMarketOpen('equity', at('2026-11-02T13:30:00Z'))).toBe(false);
    expect(isMarketOpen('equity', at('2026-11-02T14:30:00Z'))).toBe(true);
    expect(isMarketOpen('equity', at('2026-11-02T20:59:00Z'))).toBe(true);
    expect(isMarketOpen('equity', at('2026-11-02T21:00:00Z'))).toBe(false);
  });

  it('está cerrado el sábado y el domingo', () => {
    expect(isMarketOpen('equity', at('2026-11-28T17:00:00Z'))).toBe(false);
    expect(isMarketOpen('equity', at('2026-11-29T17:00:00Z'))).toBe(false);
  });

  it('ignora los festivos (el día siguiente a Acción de Gracias cuenta como hábil)', () => {
    expect(isMarketOpen('equity', at('2026-11-27T16:00:00Z'))).toBe(true);
  });

  it('la medianoche de Nueva York no se confunde con las 24:00', () => {
    // 2026-11-30T05:00Z son las 00:00 en Nueva York (EST)
    expect(isMarketOpen('equity', at('2026-11-30T05:00:00Z'))).toBe(false);
  });
});

describe('isMarketOpen: divisas y cripto', () => {
  it('las divisas operan de lunes a viernes en días UTC', () => {
    expect(isMarketOpen('forex', at('2026-11-29T23:59:59Z'))).toBe(false); // domingo
    expect(isMarketOpen('forex', at('2026-11-30T00:00:00Z'))).toBe(true); // lunes
    expect(isMarketOpen('forex', at('2026-12-04T23:59:59Z'))).toBe(true); // viernes
    expect(isMarketOpen('forex', at('2026-12-05T00:00:00Z'))).toBe(false); // sábado
  });

  it('la cripto está siempre abierta', () => {
    expect(isMarketOpen('crypto', at('2026-11-28T03:00:00Z'))).toBe(true);
    expect(isMarketOpen('crypto', at('2026-11-30T12:00:00Z'))).toBe(true);
  });
});

describe('lastMarketClose', () => {
  it('acciones: el cierre de las 16:00 de Nueva York del último día hábil', () => {
    // lunes 30 de noviembre (EST): cierra a las 21:00 UTC
    expect(lastMarketClose('equity', at('2026-11-30T22:00:00Z'))?.toISOString()).toBe(
      '2026-11-30T21:00:00.000Z',
    );
    // antes de la apertura del lunes, el cierre es el del viernes anterior
    expect(lastMarketClose('equity', at('2026-11-30T12:00:00Z'))?.toISOString()).toBe(
      '2026-11-27T21:00:00.000Z',
    );
    // en fin de semana también
    expect(lastMarketClose('equity', at('2026-11-29T12:00:00Z'))?.toISOString()).toBe(
      '2026-11-27T21:00:00.000Z',
    );
  });

  it('acciones: respeta el horario de verano', () => {
    // lunes 9 de marzo (EDT): cierra a las 20:00 UTC
    expect(lastMarketClose('equity', at('2026-03-09T21:00:00Z'))?.toISOString()).toBe(
      '2026-03-09T20:00:00.000Z',
    );
    // domingo 8 de marzo (día del cambio): el último cierre es el del viernes 6 (EST, 21:00 UTC)
    expect(lastMarketClose('equity', at('2026-03-08T15:00:00Z'))?.toISOString()).toBe(
      '2026-03-06T21:00:00.000Z',
    );
  });

  it('acciones: si el mercado sigue abierto, devuelve el cierre anterior', () => {
    expect(lastMarketClose('equity', at('2026-11-30T16:00:00Z'))?.toISOString()).toBe(
      '2026-11-27T21:00:00.000Z',
    );
  });

  it('divisas: el sábado a las 00:00 UTC', () => {
    expect(lastMarketClose('forex', at('2026-12-05T10:00:00Z'))?.toISOString()).toBe(
      '2026-12-05T00:00:00.000Z',
    );
    expect(lastMarketClose('forex', at('2026-12-06T10:00:00Z'))?.toISOString()).toBe(
      '2026-12-05T00:00:00.000Z',
    );
    expect(lastMarketClose('forex', at('2026-12-02T10:00:00Z'))?.toISOString()).toBe(
      '2026-11-28T00:00:00.000Z',
    );
  });

  it('cripto: nunca cierra', () => {
    expect(lastMarketClose('crypto', at('2026-11-30T12:00:00Z'))).toBeUndefined();
  });
});

describe('shouldSyncIntraday', () => {
  const CLOSE = '2026-11-30T21:00:00.000Z';
  const afterClose = at('2026-11-30T22:00:00Z');

  it('con el mercado abierto, sí', () => {
    expect(
      shouldSyncIntraday({
        kind: 'equity',
        lastCandle: at('2026-11-30T15:00:00Z'),
        at: at('2026-11-30T16:00:00Z'),
      }),
    ).toBe(true);
  });

  it('sin velas guardadas, no: de eso se encarga backfill', () => {
    expect(
      shouldSyncIntraday({ kind: 'equity', lastCandle: null, at: at('2026-11-30T16:00:00Z') }),
    ).toBe(false);
    expect(shouldSyncIntraday({ kind: 'crypto', lastCandle: null, at: afterClose })).toBe(false);
  });

  it('tras el cierre hace una última pasada si falta la última vela de la sesión', () => {
    expect(
      shouldSyncIntraday({
        kind: 'equity',
        lastCandle: at('2026-11-30T20:55:00Z'),
        at: afterClose,
      }),
    ).toBe(true);
  });

  it('no repite la pasada final del mismo cierre', () => {
    expect(
      shouldSyncIntraday({
        kind: 'equity',
        lastCandle: at('2026-11-30T20:55:00Z'),
        at: afterClose,
        finalPassDoneFor: new Date(CLOSE).getTime(),
      }),
    ).toBe(false);
  });

  it('no hace pasada final si ya está la vela de las 15:59 (20:59 UTC)', () => {
    expect(
      shouldSyncIntraday({
        kind: 'equity',
        lastCandle: at('2026-11-30T20:59:00Z'),
        at: afterClose,
      }),
    ).toBe(false);
  });

  it('el fin de semana solo repasa lo que falta del viernes', () => {
    const saturday = at('2026-11-28T15:00:00Z');
    expect(
      shouldSyncIntraday({ kind: 'equity', lastCandle: at('2026-11-27T20:59:00Z'), at: saturday }),
    ).toBe(false);
    expect(
      shouldSyncIntraday({ kind: 'equity', lastCandle: at('2026-11-27T19:00:00Z'), at: saturday }),
    ).toBe(true);
  });

  it('la cripto sincroniza siempre', () => {
    expect(
      shouldSyncIntraday({
        kind: 'crypto',
        lastCandle: at('2026-11-30T03:00:00Z'),
        at: afterClose,
      }),
    ).toBe(true);
  });

  it('las divisas hacen su pasada final el fin de semana', () => {
    const saturday = at('2026-12-05T10:00:00Z');
    expect(
      shouldSyncIntraday({ kind: 'forex', lastCandle: at('2026-12-04T23:30:00Z'), at: saturday }),
    ).toBe(true);
    expect(
      shouldSyncIntraday({ kind: 'forex', lastCandle: at('2026-12-04T23:59:00Z'), at: saturday }),
    ).toBe(false);
  });
});

describe('startOfUtcDay', () => {
  it('devuelve las 00:00 UTC del día', () => {
    expect(startOfUtcDay(at('2026-11-30T17:45:12Z')).toISOString()).toBe(
      '2026-11-30T00:00:00.000Z',
    );
  });
});

describe('needsFinalQuotePass', () => {
  const closeMs = Date.parse('2026-11-30T21:00:00Z');

  it('toca tras el cierre si la última cotización guardada es anterior al cierre', () => {
    expect(
      needsFinalQuotePass({
        kind: 'equity',
        lastWritten: at('2026-11-30T20:55:00Z'),
        at: at('2026-11-30T21:00:00Z'),
      }),
    ).toBe(true);
  });

  it('con el mercado cerrado y ninguna cotización guardada toca: recibe la del último cierre', () => {
    // Un símbolo recién seguido, o tras `market-data:reset`, por la noche o en fin de semana.
    for (const now of ['2026-11-30T22:00:00Z', '2026-12-01T03:00:00Z', '2026-12-05T12:00:00Z']) {
      expect(needsFinalQuotePass({ kind: 'equity', lastWritten: null, at: at(now) })).toBe(true);
    }
  });

  it('sin cotización guardada, la pasada sigue siendo UNA por cierre', () => {
    const base = { kind: 'equity', lastWritten: null } as const;

    expect(
      needsFinalQuotePass({ ...base, at: at('2026-12-01T03:00:00Z'), finalPassDoneFor: closeMs }),
    ).toBe(false);
    // El cierre siguiente (martes 21:00 UTC) vuelve a pedirla si seguía sin cotización.
    expect(
      needsFinalQuotePass({
        ...base,
        at: at('2026-12-01T22:00:00Z'),
        finalPassDoneFor: closeMs,
      }),
    ).toBe(true);
  });

  it('no toca si la última cotización guardada es del cierre o posterior', () => {
    for (const lastWritten of ['2026-11-30T21:00:00Z', '2026-11-30T21:00:10Z']) {
      expect(
        needsFinalQuotePass({
          kind: 'equity',
          lastWritten: at(lastWritten),
          at: at('2026-11-30T23:00:00Z'),
        }),
      ).toBe(false);
    }
  });

  it('no toca con el mercado abierto', () => {
    expect(
      needsFinalQuotePass({ kind: 'equity', lastWritten: null, at: at('2026-11-30T20:59:59Z') }),
    ).toBe(false);
  });

  it('no toca si la pasada ya se hizo para ese cierre, pero sí para el siguiente', () => {
    const base = { kind: 'equity', lastWritten: at('2026-11-30T20:55:00Z') } as const;

    expect(
      needsFinalQuotePass({ ...base, at: at('2026-11-30T22:00:00Z'), finalPassDoneFor: closeMs }),
    ).toBe(false);
    expect(
      needsFinalQuotePass({
        ...base,
        at: at('2026-12-01T22:00:00Z'),
        finalPassDoneFor: closeMs,
        lastWritten: at('2026-12-01T20:55:00Z'),
      }),
    ).toBe(true);
  });

  it('el fin de semana vale el cierre del viernes', () => {
    expect(
      needsFinalQuotePass({
        kind: 'equity',
        lastWritten: at('2026-11-27T20:59:00Z'),
        at: at('2026-11-28T12:00:00Z'),
      }),
    ).toBe(true);
    expect(
      needsFinalQuotePass({
        kind: 'equity',
        lastWritten: at('2026-11-27T21:00:30Z'),
        at: at('2026-11-28T12:00:00Z'),
      }),
    ).toBe(false);
  });

  it('las divisas solo la tienen si no hay ninguna cotización guardada y el mercado está cerrado', () => {
    const weekend = at('2026-11-28T12:00:00Z'); // sábado
    const saturdayCloseMs = Date.parse('2026-11-28T00:00:00Z');

    expect(needsFinalQuotePass({ kind: 'forex', lastWritten: null, at: weekend })).toBe(true);
    // Con una guardada (la del viernes) no hace falta, aunque sea anterior al cierre.
    expect(
      needsFinalQuotePass({
        kind: 'forex',
        lastWritten: at('2026-11-27T23:50:00Z'),
        at: weekend,
      }),
    ).toBe(false);
    // Una sola por cierre.
    expect(
      needsFinalQuotePass({
        kind: 'forex',
        lastWritten: null,
        at: weekend,
        finalPassDoneFor: saturdayCloseMs,
      }),
    ).toBe(false);
    // Entre semana el mercado está abierto: el sondeo normal la da.
    expect(
      needsFinalQuotePass({ kind: 'forex', lastWritten: null, at: at('2026-11-30T12:00:00Z') }),
    ).toBe(false);
  });

  it('la cripto no cierra nunca: no hay pasada final', () => {
    expect(
      needsFinalQuotePass({ kind: 'crypto', lastWritten: null, at: at('2026-11-28T12:00:00Z') }),
    ).toBe(false);
  });
});
