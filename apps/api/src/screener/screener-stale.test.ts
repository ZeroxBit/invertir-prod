import { describe, expect, it } from 'vitest';

import {
  STALE_MARGIN_BUSINESS_DAYS,
  businessDayNumber,
  isStale,
  latestQuotedAt,
  quoteBusinessDay,
  referenceBusinessDay,
} from './screener-stale';

const at = (iso: string) => new Date(iso);

describe('businessDayNumber', () => {
  it('crece de uno en uno por día hábil, de lunes a viernes', () => {
    // Lunes 7 a viernes 11 de diciembre de 2026.
    const days = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'].map(
      businessDayNumber,
    );
    expect(days.map((day) => day - (days[0] as number))).toEqual([0, 1, 2, 3, 4]);
  });

  it('el fin de semana cuenta como el viernes anterior', () => {
    expect(businessDayNumber('2026-12-12')).toBe(businessDayNumber('2026-12-11')); // sábado
    expect(businessDayNumber('2026-12-13')).toBe(businessDayNumber('2026-12-11')); // domingo
  });

  it('del viernes al lunes hay un día hábil', () => {
    expect(businessDayNumber('2026-12-14') - businessDayNumber('2026-12-11')).toBe(1);
    expect(businessDayNumber('2026-12-14') - businessDayNumber('2026-12-13')).toBe(1);
  });

  it('una semana son cinco días hábiles, también al cruzar mes, año y bisiesto', () => {
    expect(businessDayNumber('2026-12-14') - businessDayNumber('2026-12-07')).toBe(5);
    expect(businessDayNumber('2027-01-04') - businessDayNumber('2026-12-28')).toBe(5);
    expect(businessDayNumber('2028-03-06') - businessDayNumber('2028-02-28')).toBe(5);
    // Del jueves 31 de diciembre al lunes 4 de enero: viernes 1 y lunes 4.
    expect(businessDayNumber('2027-01-04') - businessDayNumber('2026-12-31')).toBe(2);
  });

  it('funciona antes de 1970', () => {
    expect(businessDayNumber('1969-12-30') - businessDayNumber('1969-12-29')).toBe(1);
    expect(businessDayNumber('1969-12-29') - businessDayNumber('1969-12-26')).toBe(1);
  });
});

describe('día hábil de una cotización y de referencia', () => {
  it('una acción: el día de Nueva York de su cotización, no el UTC', () => {
    // Viernes 11 de diciembre, 16:00 en Nueva York = 21:00 UTC; viernes a las 23:30 allí = sábado 04:30 UTC.
    const friday = businessDayNumber('2026-12-11');
    expect(quoteBusinessDay('AAPL', 'stock', at('2026-12-11T21:00:00.000Z'))).toBe(friday);
    expect(quoteBusinessDay('AAPL', 'stock', at('2026-12-12T04:30:00.000Z'))).toBe(friday);
  });

  it('un ETF irlandés: el día UTC de su cotización (Alpha Vantage la pone a las 00:00 UTC de la sesión)', () => {
    expect(quoteBusinessDay('CSPX.L', 'etf', at('2026-12-11T00:00:00.000Z'))).toBe(
      businessDayNumber('2026-12-11'),
    );
  });

  it('un sábado o domingo cuenta como el viernes', () => {
    expect(quoteBusinessDay('AAPL', 'stock', at('2026-12-13T15:00:00.000Z'))).toBe(
      businessDayNumber('2026-12-11'),
    );
  });

  it('la referencia es el día de Nueva York del precio más reciente', () => {
    expect(referenceBusinessDay(at('2026-12-14T01:00:00.000Z'))).toBe(
      businessDayNumber('2026-12-11'), // domingo 13 por la noche en Nueva York
    );
    expect(referenceBusinessDay(at('2026-12-14T15:00:00.000Z'))).toBe(
      businessDayNumber('2026-12-14'),
    );
  });
});

describe('isStale', () => {
  const FRIDAY_CLOSE = at('2026-12-11T21:00:00.000Z');
  const MONDAY_MORNING = at('2026-12-14T14:35:00.000Z'); // 09:35 en Nueva York

  it('el dato más reciente de la respuesta no es viejo', () => {
    expect(isStale('AAPL', 'stock', FRIDAY_CLOSE, FRIDAY_CLOSE)).toBe(false);
  });

  it('el mismo día, a otra hora, no es viejo', () => {
    expect(isStale('AAPL', 'stock', at('2026-12-11T15:00:00.000Z'), FRIDAY_CLOSE)).toBe(false);
  });

  it('una acción de una sesión anterior a la más reciente es vieja', () => {
    expect(isStale('AAPL', 'stock', at('2026-12-10T21:00:00.000Z'), FRIDAY_CLOSE)).toBe(true);
  });

  it('con fin de semana: el viernes frente a un sábado o domingo no es viejo (no hay sesión)', () => {
    expect(isStale('AAPL', 'stock', FRIDAY_CLOSE, at('2026-12-13T15:00:00.000Z'))).toBe(false);
    expect(isStale('AAPL', 'stock', FRIDAY_CLOSE, at('2026-12-12T15:00:00.000Z'))).toBe(false);
  });

  it('el jueves frente a un fin de semana sí es viejo (se saltó el viernes)', () => {
    expect(isStale('AAPL', 'stock', at('2026-12-10T21:00:00.000Z'), FRIDAY_CLOSE)).toBe(true);
    expect(
      isStale('AAPL', 'stock', at('2026-12-10T21:00:00.000Z'), at('2026-12-13T15:00:00.000Z')),
    ).toBe(true);
  });

  it('el lunes por la mañana, una acción que cerró el viernes frente a otra ya cotizada el lunes es vieja', () => {
    expect(isStale('AAPL', 'stock', FRIDAY_CLOSE, MONDAY_MORNING)).toBe(true);
  });

  describe('ETF irlandés (solo cierre diario): un día hábil de margen', () => {
    // Alpha Vantage pone la hora a las 00:00 UTC de la sesión de Londres.
    const LONDON_FRIDAY = at('2026-12-11T00:00:00.000Z');

    it('el cierre del viernes de Londres el lunes por la mañana no es viejo', () => {
      expect(isStale('CSPX.L', 'etf', LONDON_FRIDAY, MONDAY_MORNING)).toBe(false);
    });

    it('con el lunes de Londres cerrado, la acción del viernes sí lo es, pero el ETF no', () => {
      expect(isStale('AAPL', 'stock', FRIDAY_CLOSE, MONDAY_MORNING)).toBe(true);
      expect(isStale('VUSA.L', 'etf', LONDON_FRIDAY, MONDAY_MORNING)).toBe(false);
    });

    it('el martes, el cierre del viernes ya es de hace dos días hábiles: viejo', () => {
      expect(isStale('CSPX.L', 'etf', LONDON_FRIDAY, at('2026-12-15T15:00:00.000Z'))).toBe(true);
    });

    it('un jueves de Londres frente al lunes de Nueva York es viejo (dos días hábiles)', () => {
      expect(isStale('CSPX.L', 'etf', at('2026-12-10T00:00:00.000Z'), MONDAY_MORNING)).toBe(true);
    });

    it('un día de diferencia entre semana está dentro del margen', () => {
      expect(
        isStale('CSPX.L', 'etf', at('2026-12-09T00:00:00.000Z'), at('2026-12-10T15:00:00.000Z')),
      ).toBe(false);
    });

    it('un ETF de EE.UU. no tiene margen (cotiza en la sesión de Nueva York)', () => {
      expect(isStale('SPY', 'etf', at('2026-12-10T21:00:00.000Z'), FRIDAY_CLOSE)).toBe(true);
    });
  });

  it('un valor sin cotización no está viejo, y sin ninguna cotización en la respuesta, nada lo está', () => {
    expect(isStale('JPM', 'stock', null, FRIDAY_CLOSE)).toBe(false);
    expect(isStale('AAPL', 'stock', FRIDAY_CLOSE, null)).toBe(false);
  });

  it('los márgenes son 0 y 1 días hábiles', () => {
    expect(STALE_MARGIN_BUSINESS_DAYS).toEqual({ intraday: 0, dailyOnly: 1 });
  });
});

describe('latestQuotedAt', () => {
  it('el instante más reciente, ignorando los null', () => {
    expect(
      latestQuotedAt([
        at('2026-12-10T10:00:00.000Z'),
        null,
        at('2026-12-11T10:00:00.000Z'),
        at('2026-12-09T10:00:00.000Z'),
      ]),
    ).toEqual(at('2026-12-11T10:00:00.000Z'));
  });

  it('sin ninguno, null', () => {
    expect(latestQuotedAt([])).toBeNull();
    expect(latestQuotedAt([null, null])).toBeNull();
  });
});
