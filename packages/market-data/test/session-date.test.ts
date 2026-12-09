import { describe, expect, it } from 'vitest';

import { quoteSessionDate } from '../src';

describe('quoteSessionDate', () => {
  describe('acciones y ETF de EE.UU.: fecha en Nueva York', () => {
    it('tras el cierre, la fecha UTC ya es la del día siguiente pero la sesión es la de Nueva York', () => {
      // 20:30 de Nueva York (EST) del 2026-12-07 = 01:30 UTC del 2026-12-08
      expect(quoteSessionDate('AAPL', 'stock', new Date('2026-12-08T01:30:00Z'))).toBe(
        '2026-12-07',
      );
    });

    it('durante la sesión coincide con la fecha UTC', () => {
      expect(quoteSessionDate('AAPL', 'stock', new Date('2026-12-07T15:00:00Z'))).toBe(
        '2026-12-07',
      );
    });

    it('en verano (UTC-4) la medianoche UTC todavía es el día anterior', () => {
      expect(quoteSessionDate('MSFT', 'stock', new Date('2026-07-01T03:00:00Z'))).toBe(
        '2026-06-30',
      );
      expect(quoteSessionDate('MSFT', 'stock', new Date('2026-07-01T04:00:00Z'))).toBe(
        '2026-07-01',
      );
    });

    it('respeta el cambio de hora: el horario de verano empieza el 2026-03-08', () => {
      // antes del cambio (UTC-5): 04:30 UTC es 23:30 del día anterior
      expect(quoteSessionDate('AAPL', 'stock', new Date('2026-03-08T04:30:00Z'))).toBe(
        '2026-03-07',
      );
      // después del cambio (UTC-4): 03:30 UTC del día 9 es 23:30 del día 8
      expect(quoteSessionDate('AAPL', 'stock', new Date('2026-03-09T03:30:00Z'))).toBe(
        '2026-03-08',
      );
    });

    it('respeta el cambio de hora: el horario de verano termina el 2026-11-01', () => {
      // con UTC-4 serían las 00:30 del día 2; con UTC-5 (ya en invierno) son las 23:30 del día 1
      expect(quoteSessionDate('AAPL', 'stock', new Date('2026-11-02T04:30:00Z'))).toBe(
        '2026-11-01',
      );
    });

    it('los ETF de EE.UU. y los índices usan Nueva York', () => {
      const instant = new Date('2026-12-07T00:00:00Z');
      expect(quoteSessionDate('SPY', 'etf', instant)).toBe('2026-12-06');
      expect(quoteSessionDate('SPX', 'index', instant)).toBe('2026-12-06');
    });
  });

  describe('divisas, cripto y materias primas: fecha UTC', () => {
    const instant = new Date('2026-12-08T01:30:00Z');

    it('forex', () => {
      expect(quoteSessionDate('EUR/USD', 'forex', instant)).toBe('2026-12-08');
    });

    it('cripto', () => {
      expect(quoteSessionDate('BTC/USD', 'crypto', instant)).toBe('2026-12-08');
    });

    it('materias primas', () => {
      expect(quoteSessionDate('XAU/USD', 'commodity', instant)).toBe('2026-12-08');
    });
  });

  describe('ETF irlandeses: fecha UTC', () => {
    it('Alpha Vantage pone la actualización a las 00:00 UTC de la sesión', () => {
      const instant = new Date('2026-12-07T00:00:00Z');
      expect(quoteSessionDate('CSPX.L', 'etf', instant)).toBe('2026-12-07');
      // un ETF que no es irlandés, con el mismo instante, cae en el día anterior en Nueva York
      expect(quoteSessionDate('SPY', 'etf', instant)).toBe('2026-12-06');
    });

    it('reconoce el símbolo sin distinguir mayúsculas', () => {
      expect(quoteSessionDate('cspx.l', 'etf', new Date('2026-07-01T00:00:00Z'))).toBe(
        '2026-07-01',
      );
    });

    it('también los demás de la lista curada', () => {
      expect(quoteSessionDate('EXUS.DE', 'etf', new Date('2026-12-07T00:00:00Z'))).toBe(
        '2026-12-07',
      );
    });

    it('un valor de Xetra que no está en la lista (SAP.DE) sigue la fecha de Nueva York', () => {
      expect(quoteSessionDate('SAP.DE', 'stock', new Date('2026-12-08T01:30:00Z'))).toBe(
        '2026-12-07',
      );
    });
  });

  it('lanza un error con una fecha inválida', () => {
    expect(() => quoteSessionDate('AAPL', 'stock', new Date('no es una fecha'))).toThrow(
      RangeError,
    );
  });
});
