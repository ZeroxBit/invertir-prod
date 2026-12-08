// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QuoteTime, isSessionOnlyTime } from './quote-time';

const SESSION = '2026-12-04T00:00:00.000Z';
const MOMENT = '2026-12-04T20:35:00.000Z';

beforeEach(() => {
  // La zona del navegador de la prueba: Ciudad de México (GMT-6 en diciembre).
  vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
    timeZone: 'America/Mexico_City',
  } as Intl.ResolvedDateTimeFormatOptions);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('isSessionOnlyTime', () => {
  it('medianoche UTC en blanco es una sesión; cualquier otra hora, un momento', () => {
    expect(isSessionOnlyTime(SESSION)).toBe(true);
    expect(isSessionOnlyTime(SESSION, { symbol: 'CSPX.L' })).toBe(true);
    expect(isSessionOnlyTime(MOMENT)).toBe(false);
    expect(isSessionOnlyTime('2026-12-04T00:00:00.001Z')).toBe(false);
    expect(isSessionOnlyTime('2026-12-04T00:01:00.000Z')).toBe(false);
  });

  it('divisas y cripto cotizan las 24 horas: la medianoche UTC es un momento de verdad', () => {
    expect(isSessionOnlyTime(SESSION, { symbol: 'EUR/USD' })).toBe(false);
    expect(isSessionOnlyTime(SESSION, { symbol: 'BTC/USD' })).toBe(false);
    expect(isSessionOnlyTime(SESSION, { type: 'crypto' })).toBe(false);
    expect(isSessionOnlyTime(SESSION, { type: 'forex', symbol: 'AAPL' })).toBe(false);
  });

  it('si se sabe que solo tiene datos diarios (o que tiene intradía) manda ese dato', () => {
    expect(isSessionOnlyTime(SESSION, { dailyOnly: true })).toBe(true);
    expect(isSessionOnlyTime(SESSION, { dailyOnly: false })).toBe(false);
    expect(isSessionOnlyTime(SESSION, { dailyOnly: true, symbol: 'EUR/USD' })).toBe(true);
    // Con datos diarios, una hora que no es medianoche sigue siendo un momento.
    expect(isSessionOnlyTime(MOMENT, { dailyOnly: true })).toBe(false);
  });

  it('una fecha inválida no es una sesión', () => {
    expect(isSessionOnlyTime('no es una fecha')).toBe(false);
  });
});

describe('QuoteTime', () => {
  it('una sesión se enseña como fecha en UTC, sin la hora que saldría en la zona local', () => {
    const { container } = render(<QuoteTime iso={SESSION} symbol="CSPX.L" />);

    const time = container.querySelector('time');
    expect(time?.textContent).toBe('4 dic 2026');
    expect(time?.getAttribute('datetime')).toBe(SESSION);
    expect(container.textContent).not.toMatch(/18:00|3 dic/);
  });

  it('un momento se enseña en la zona del navegador', () => {
    const { container } = render(<QuoteTime iso={MOMENT} symbol="AAPL" />);

    expect(container.querySelector('time')?.textContent).toBe('4 dic 2026, 14:35 GMT-6');
  });

  it('una divisa a medianoche UTC se enseña con su hora local', () => {
    const { container } = render(<QuoteTime iso={SESSION} symbol="EUR/USD" />);

    expect(container.querySelector('time')?.textContent).toBe('3 dic 2026, 18:00 GMT-6');
  });

  it('la fecha de la sesión sale igual en el servidor y en el navegador', () => {
    const html = renderToString(<QuoteTime iso={SESSION} symbol="CSPX.L" />);

    expect(html).toContain('4 dic 2026');
    expect(html).not.toContain('UTC');
  });

  it('pasa la clase al elemento', () => {
    const { container } = render(<QuoteTime iso={SESSION} className="x" />);
    expect(container.querySelector('time')?.className).toBe('x');
  });
});
