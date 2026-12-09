import { describe, expect, it } from 'vitest';
import {
  capText,
  capTitle,
  distanceToAverage,
  isDailyOnly,
  pricesAsOfText,
  priceText,
  quoteDayText,
  ratioText,
  rsiZone,
  stalePriceTitle,
  yieldText,
} from './format';
import { makeRow } from './test-fixtures';

const NBSP = ' ';

describe('isDailyOnly', () => {
  it('lo dice el campo dailyOnly de la fila', () => {
    expect(isDailyOnly(makeRow('CSPX.L', { dailyOnly: true }))).toBe(true);
    expect(isDailyOnly(makeRow('AAPL', { dailyOnly: false }))).toBe(false);
  });

  it('no lo deduce del tipo ni de la bolsa', () => {
    expect(isDailyOnly(makeRow('X', { type: 'etf', exchange: 'LSE', dailyOnly: false }))).toBe(
      false,
    );
    expect(isDailyOnly(makeRow('Y', { type: 'etf', exchange: 'XETRA', dailyOnly: false }))).toBe(
      false,
    );
    expect(isDailyOnly(makeRow('Z', { type: 'stock', exchange: 'NASDAQ', dailyOnly: true }))).toBe(
      true,
    );
  });
});

describe('cifras', () => {
  it('el precio lleva la divisa de la fila, también los peniques', () => {
    expect(priceText(makeRow('AAPL', { price: 150.25 }))).toBe(`USD${NBSP}150.25`);
    expect(priceText(makeRow('EQQQ.L', { type: 'etf', currency: 'GBX', price: 50_123.4 }))).toBe(
      `50,123.40${NBSP}GBX`,
    );
  });

  it('la capitalización va compacta y con el importe exacto aparte', () => {
    expect(capText(2_500_000_000_000)).toBe(`USD 2.5${NBSP}B`);
    expect(capText(450_000_000_000)).toBe(`USD 450${NBSP}mil${NBSP}M`);
    expect(capTitle(2_500_000_000_000)).toBe('USD 2,500,000,000,000');
    expect(capText(null)).toBe('—');
    expect(capTitle(null)).toBeUndefined();
  });

  it('P/E y RSI con un decimal; el dividendo sin signo', () => {
    expect(ratioText(28.44)).toBe('28.4');
    expect(ratioText(null)).toBe('—');
    expect(yieldText(0.55)).toBe('0.55%');
    expect(yieldText(null)).toBe('—');
  });

  it('la distancia a una media sale del precio y la media, o es nula', () => {
    expect(distanceToAverage(110, 100)).toBeCloseTo(10);
    expect(distanceToAverage(90, 100)).toBeCloseTo(-10);
    expect(distanceToAverage(null, 100)).toBeNull();
    expect(distanceToAverage(100, null)).toBeNull();
    expect(distanceToAverage(100, 0)).toBeNull();
  });

  it('el RSI está sobrevendido por debajo de 30 y sobrecomprado por encima de 70', () => {
    expect(rsiZone(29.9)).toBe('oversold');
    expect(rsiZone(30)).toBe('normal');
    expect(rsiZone(70)).toBe('normal');
    expect(rsiZone(70.1)).toBe('overbought');
    expect(rsiZone(null)).toBeNull();
  });
});

describe('hora de los precios', () => {
  // 9 de diciembre de 2026, 20:59 UTC: 15:59 en Lima (UTC-5).
  const iso = '2026-12-09T20:59:00.000Z';

  it('«Precios de las HH:MM del D mmm» en la zona que se le dé', () => {
    expect(pricesAsOfText(iso, 'America/Lima')).toBe('Precios de las 15:59 del 9 dic');
    expect(pricesAsOfText(iso, 'UTC')).toBe('Precios de las 20:59 del 9 dic');
  });

  it('el día puede cambiar con la zona', () => {
    // 02:30 UTC del 10: en Lima todavía es el 9, a las 21:30.
    expect(pricesAsOfText('2026-12-10T02:30:00.000Z', 'America/Lima')).toBe(
      'Precios de las 21:30 del 9 dic',
    );
  });

  it('una hora que es solo la sesión (medianoche UTC) se escribe sin hora y en UTC', () => {
    expect(pricesAsOfText('2026-12-09T00:00:00.000Z', 'America/Lima')).toBe('Precios del 9 dic');
  });

  it('un instante inválido no rompe', () => {
    expect(pricesAsOfText('no es una fecha', 'UTC')).toBe('—');
    expect(quoteDayText('no es una fecha', 'UTC')).toBe('—');
  });

  it('el aviso de precio de una sesión anterior dice el día de esa cotización', () => {
    expect(stalePriceTitle('2026-12-08T20:59:00.000Z', 'America/Lima')).toBe('Precio del 8 dic');
    expect(stalePriceTitle('2026-12-08T00:00:00.000Z', 'America/Lima')).toBe('Precio del 8 dic');
    expect(stalePriceTitle(null, 'UTC')).toBe('Precio de una sesión anterior');
  });
});
