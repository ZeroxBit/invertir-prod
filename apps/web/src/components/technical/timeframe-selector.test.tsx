// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { buildSelectorItems } from './lib/selector';
import { makeSummary, makeTally } from './test-fixtures';
import { TimeframeSelector } from './timeframe-selector';

afterEach(cleanup);

function renderSelector(
  options: {
    active?: '5m' | '1h' | '1d' | '1w';
    unavailable?: string[];
    intraday?: boolean;
    symbol?: string;
  } = {},
) {
  const { active = '1d', unavailable = [], intraday = true, symbol = 'AAPL' } = options;
  const summary = makeSummary(unavailable, {
    '1h': makeTally({ signal: 'strong_sell', score: -0.7 }),
    '1w': makeTally({ signal: 'neutral', score: 0 }),
  });
  return render(
    <TimeframeSelector
      symbol={symbol}
      active={active}
      items={buildSelectorItems(summary, intraday)}
    />,
  );
}

const nav = () => within(screen.getByRole('navigation', { name: 'Temporalidad del análisis' }));

describe('TimeframeSelector', () => {
  it('muestra las 8 temporalidades con su etiqueta', () => {
    renderSelector();

    expect(
      nav()
        .getAllByRole('link')
        .map((link) => within(link).getAllByText(/./)[0]?.textContent),
    ).toEqual(['5 min', '15 min', '30 min', '1 h', '4 h', 'Diario', 'Semanal', 'Mensual']);
  });

  it('cada una enlaza a su temporalidad; la diaria va sin parámetros', () => {
    renderSelector();

    const hrefs = Object.fromEntries(
      nav()
        .getAllByRole('link')
        .map((link) => [
          link.textContent?.match(/^(\d+ min|\d+ h|Diario|Semanal|Mensual)/)?.[1],
          link.getAttribute('href'),
        ]),
    );
    expect(hrefs['Diario']).toBe('/instrumento/AAPL/tecnico');
    expect(hrefs['1 h']).toBe('/instrumento/AAPL/tecnico?interval=1h');
    expect(hrefs['Mensual']).toBe('/instrumento/AAPL/tecnico?interval=1M');
    expect(hrefs['5 min']).toBe('/instrumento/AAPL/tecnico?interval=5m');
  });

  it('marca con aria-current="page" solo la temporalidad activa', () => {
    renderSelector({ active: '1h' });

    const current = nav()
      .getAllByRole('link')
      .filter((link) => link.getAttribute('aria-current') === 'page');
    expect(current).toHaveLength(1);
    expect(current[0]?.textContent).toContain('1 h');
  });

  it('muestra la señal global de cada temporalidad como insignia con texto', () => {
    renderSelector();

    const hour = nav().getByRole('link', { name: /^1 h/ });
    expect(within(hour).getByText('Venta fuerte')).toBeTruthy();
    expect(hour.querySelector('[data-signal="strong_sell"]')).not.toBeNull();
    const week = nav().getByRole('link', { name: /^Semanal/ });
    expect(within(week).getByText('Neutral')).toBeTruthy();
    const day = nav().getByRole('link', { name: /^Diario/ });
    expect(within(day).getByText('Compra')).toBeTruthy();
  });

  it('las no disponibles van deshabilitadas, sin enlace y con su explicación', () => {
    renderSelector({ unavailable: ['5m', '4h'] });

    const disabled = nav()
      .getAllByRole('link')
      .filter((link) => link.getAttribute('aria-disabled') === 'true');
    expect(disabled).toHaveLength(2);
    for (const item of disabled) {
      expect(item.hasAttribute('href')).toBe(false);
      expect(item.getAttribute('title')).toBe(
        'Todavía no hay velas suficientes de esta temporalidad',
      );
      expect(within(item).getByText('No disponible')).toBeTruthy();
      expect(item.textContent).toContain(': Todavía no hay velas suficientes de esta temporalidad');
    }
    expect(nav().getAllByRole('link')).toHaveLength(8);
  });

  it('un instrumento sin datos intradía (CSPX.L) deshabilita 5 min a 4 h y explica por qué', () => {
    renderSelector({
      symbol: 'CSPX.L',
      intraday: false,
      unavailable: ['5m', '15m', '30m', '1h', '4h'],
    });

    const disabled = nav()
      .getAllByRole('link')
      .filter((link) => link.getAttribute('aria-disabled') === 'true');
    expect(disabled).toHaveLength(5);
    expect(disabled[0]?.getAttribute('title')).toBe(
      'Este instrumento solo tiene velas diarias, sin datos intradía',
    );
    const enabled = nav()
      .getAllByRole('link')
      .filter((link) => link.getAttribute('aria-disabled') !== 'true');
    expect(enabled.map((link) => link.getAttribute('href'))).toEqual([
      '/instrumento/CSPX.L/tecnico',
      '/instrumento/CSPX.L/tecnico?interval=1w',
      '/instrumento/CSPX.L/tecnico?interval=1M',
    ]);
  });

  it('el contenedor se desplaza en horizontal y es relative (los textos sr-only no ensanchan la página)', () => {
    renderSelector({ unavailable: ['5m'] });

    const wrapper = screen.getByRole('navigation', { name: 'Temporalidad del análisis' });
    expect(wrapper.className).toContain('overflow-x-auto');
    expect(wrapper.className).toContain('relative');
  });

  it('sin resumen no muestra insignias en las disponibles', () => {
    render(<TimeframeSelector symbol="AAPL" active="1d" items={buildSelectorItems(null, true)} />);

    expect(nav().queryByText('Compra')).toBeNull();
    expect(nav().getAllByRole('link')).toHaveLength(8);
  });
});
