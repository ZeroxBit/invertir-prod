// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { HistoryFilters } from './history-filters';
import { parseHistoryParams } from './lib/history-params';

afterEach(cleanup);

const TODAY = '2026-12-01';
const DEFAULTS = parseHistoryParams({}, TODAY);

const hrefs = (nav: HTMLElement) =>
  within(nav)
    .getAllByRole('link')
    .map((link) => link.getAttribute('href'));

describe('HistoryFilters', () => {
  it('los intervalos son enlaces que conservan el periodo y vuelven a la página 1', () => {
    render(<HistoryFilters symbol="AAPL" params={{ ...DEFAULTS, page: 4 }} today={TODAY} />);

    const nav = screen.getByRole('navigation', { name: 'Intervalo de las velas' });
    expect(
      within(nav)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Diario', 'Semanal', 'Mensual']);
    expect(hrefs(nav)).toEqual([
      '/instrumento/AAPL/historicos?interval=1d&from=2026-09-01&to=2026-12-01',
      '/instrumento/AAPL/historicos?interval=1w&from=2026-09-01&to=2026-12-01',
      '/instrumento/AAPL/historicos?interval=1M&from=2026-09-01&to=2026-12-01',
    ]);
  });

  it('marca con aria-current el intervalo elegido', () => {
    render(<HistoryFilters symbol="AAPL" params={{ ...DEFAULTS, interval: '1w' }} today={TODAY} />);

    const nav = screen.getByRole('navigation', { name: 'Intervalo de las velas' });
    const current = within(nav)
      .getAllByRole('link')
      .filter((link) => link.getAttribute('aria-current') === 'true');
    expect(current.map((link) => link.textContent)).toEqual(['Semanal']);
  });

  it('los atajos 1M, 3M, 1A, 5A y Máx llevan el periodo en la URL y conservan el intervalo', () => {
    render(<HistoryFilters symbol="AAPL" params={{ ...DEFAULTS, interval: '1w' }} today={TODAY} />);

    const nav = screen.getByRole('navigation', { name: 'Periodo' });
    expect(
      within(nav)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['1M', '3M', '1A', '5A', 'Máx']);
    expect(hrefs(nav)).toEqual([
      '/instrumento/AAPL/historicos?interval=1w&from=2026-11-01&to=2026-12-01',
      '/instrumento/AAPL/historicos?interval=1w&from=2026-09-01&to=2026-12-01',
      '/instrumento/AAPL/historicos?interval=1w&from=2025-12-01&to=2026-12-01',
      '/instrumento/AAPL/historicos?interval=1w&from=2021-12-01&to=2026-12-01',
      '/instrumento/AAPL/historicos?interval=1w&from=1970-01-01&to=2026-12-01',
    ]);
  });

  it('por defecto está activo el atajo 3M', () => {
    render(<HistoryFilters symbol="AAPL" params={DEFAULTS} today={TODAY} />);

    const nav = screen.getByRole('navigation', { name: 'Periodo' });
    const current = within(nav)
      .getAllByRole('link')
      .filter((link) => link.getAttribute('aria-current') === 'true');
    expect(current.map((link) => link.textContent)).toEqual(['3M']);
  });

  it('con un periodo propio ningún atajo está activo', () => {
    render(
      <HistoryFilters
        symbol="AAPL"
        params={{ ...DEFAULTS, from: '2026-01-10', to: '2026-02-20' }}
        today={TODAY}
      />,
    );

    const nav = screen.getByRole('navigation', { name: 'Periodo' });
    expect(
      within(nav)
        .getAllByRole('link')
        .some((l) => l.hasAttribute('aria-current')),
    ).toBe(false);
  });

  it('el formulario es un GET a la misma ruta con las fechas y el intervalo (funciona sin JS)', () => {
    const { container } = render(
      <HistoryFilters symbol="EUR/USD" params={{ ...DEFAULTS, interval: '1M' }} today={TODAY} />,
    );

    const form = container.querySelector('form');
    expect(form?.getAttribute('method')).toBe('get');
    expect(form?.getAttribute('action')).toBe('/instrumento/EUR_USD/historicos');
    expect(form?.querySelector<HTMLInputElement>('input[name=interval]')?.value).toBe('1M');
    expect(form?.querySelector<HTMLInputElement>('input[name=interval]')?.type).toBe('hidden');
    expect(screen.getByLabelText('Desde')).toMatchObject({ type: 'date', value: '2026-09-01' });
    expect(screen.getByLabelText('Hasta')).toMatchObject({ type: 'date', value: '2026-12-01' });
    expect(screen.getByRole('button', { name: 'Aplicar' })).toMatchObject({ type: 'submit' });
  });

  it('los enlaces de un par usan el slug (EUR_USD)', () => {
    render(<HistoryFilters symbol="EUR/USD" params={DEFAULTS} today={TODAY} />);

    for (const href of hrefs(screen.getByRole('navigation', { name: 'Periodo' }))) {
      expect(href?.startsWith('/instrumento/EUR_USD/historicos?')).toBe(true);
    }
  });
});
