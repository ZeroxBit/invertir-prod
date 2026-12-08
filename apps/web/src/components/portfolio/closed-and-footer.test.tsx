// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ClosedPositionsSection } from './closed-positions';
import { PortfolioFooterNotes, describeFxRate, describeQuoteInterval } from './footer-notes';
import { MockDataNotice, PortfolioEmpty, PortfolioError, WarningsNotice } from './notices';
import { BTC, makeClosed, makePortfolio } from './test-fixtures';
import { fireEvent } from '@testing-library/react';
import { vi } from 'vitest';

afterEach(cleanup);

const NBSP = ' ';

describe('ClosedPositionsSection', () => {
  it('sin posiciones cerradas no pinta nada', () => {
    const { container } = render(<ClosedPositionsSection positions={[]} currency="USD" />);
    expect(container.textContent).toBe('');
  });

  it('es una sección plegable, cerrada al principio, con lo que dejó cada posición', () => {
    render(<ClosedPositionsSection positions={[makeClosed()]} currency="USD" />);
    const details = screen.getByTestId('closed-positions') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(details.querySelector('summary')?.textContent).toContain('Posiciones cerradas');
    expect(details.querySelector('summary')?.textContent).toContain('(1)');

    const row = within(details).getAllByRole('row')[1]!;
    expect(within(row).getByRole('link', { name: BTC.symbol }).getAttribute('href')).toBe(
      '/instrumento/BTC_USD',
    );
    expect(row.textContent).toContain('20 nov 2026');
    // Una pérdida realizada, con signo.
    expect(row.textContent).toContain(`-USD${NBSP}120.50`);
    expect(row.textContent).toContain(`USD${NBSP}0.00`);
  });
});

describe('PortfolioFooterNotes', () => {
  it('dice cada cuánto se actualizan los precios', () => {
    expect(describeQuoteInterval(10)).toBe('Los precios se actualizan cada 10 s.');
    expect(describeQuoteInterval(120)).toBe('Los precios se actualizan cada 2 min.');
    expect(describeQuoteInterval(null)).toContain('todavía no se sabe');
    expect(describeQuoteInterval(0)).toContain('todavía no se sabe');
  });

  it('describe el tipo de cambio con su origen y su fecha', () => {
    const { container, rerender } = render(
      <p>
        {describeFxRate({
          pair: 'GBP/USD',
          rate: 1.2812,
          at: '2026-12-05T00:00:00.000Z',
          source: 'daily',
        })}
      </p>,
    );
    expect(container.textContent).toBe('GBP/USD: 1.2812 (cierre diario del 5 dic 2026)');

    rerender(
      <p>
        {describeFxRate({
          pair: 'USD/MXN',
          rate: 17.5,
          at: '2026-12-07T20:00:00.000Z',
          source: 'quote',
        })}
      </p>,
    );
    expect(container.textContent).toMatch(/^USD\/MXN: 17\.5 \(cotización del .+\)$/);
  });

  describe('la hora de una cotización va en la zona del navegador, no en una fija', () => {
    afterEach(() => vi.restoreAllMocks());

    it.each([
      ['America/Mexico_City', '7 dic 2026, 14:00 GMT-6'],
      ['Asia/Tokyo', '8 dic 2026, 05:00 GMT+9'],
    ])('con el navegador en %s sale %s', (timeZone, expected) => {
      vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
        timeZone,
      } as Intl.ResolvedDateTimeFormatOptions);

      const { container } = render(
        <p>
          {describeFxRate({
            pair: 'USD/MXN',
            rate: 17.5,
            at: '2026-12-07T20:00:00.000Z',
            source: 'quote',
          })}
        </p>,
      );

      const time = container.querySelector('time');
      expect(time?.textContent).toBe(expected);
      expect(time?.getAttribute('datetime')).toBe('2026-12-07T20:00:00.000Z');
    });

    it('el cierre diario no lleva hora: su fecha no depende de la zona', () => {
      vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
        timeZone: 'Asia/Tokyo',
      } as Intl.ResolvedDateTimeFormatOptions);

      const { container } = render(
        <p>
          {describeFxRate({
            pair: 'GBP/USD',
            rate: 1.2812,
            at: '2026-12-05T00:00:00.000Z',
            source: 'daily',
          })}
        </p>,
      );

      expect(container.querySelector('time')).toBeNull();
      expect(container.textContent).toContain('5 dic 2026');
    });
  });

  it('explica el tipo de cambio usado, el método de costo y que no es asesoría', () => {
    render(<PortfolioFooterNotes portfolio={makePortfolio()} />);
    const footer = screen.getByTestId('portfolio-footer');
    expect(footer.textContent).toContain('Los precios se actualizan cada 10 s.');
    expect(footer.textContent).toContain('GBP/USD: 1.2812');
    expect(footer.textContent).toContain('Método de costo promedio');
    expect(footer.textContent).toContain('no es asesoría fiscal ni de inversión');
  });

  it('sin tipos de cambio dice que no se usó ninguno', () => {
    render(<PortfolioFooterNotes portfolio={makePortfolio({ fxRates: [] })} />);
    expect(screen.getByTestId('portfolio-footer').textContent).toContain(
      'No se usó ningún tipo de cambio',
    );
  });
});

describe('avisos y estados', () => {
  it('los precios simulados se avisan solo con datos "mock"', () => {
    const { rerender } = render(<MockDataNotice kind="mock" />);
    expect(screen.getByTestId('mock-notice').textContent).toContain('Precios simulados');
    expect(screen.getByTestId('mock-notice').textContent).toContain('no son reales');
    rerender(<MockDataNotice kind="real" />);
    expect(screen.queryByTestId('mock-notice')).toBeNull();
    rerender(<MockDataNotice kind={null} />);
    expect(screen.queryByTestId('mock-notice')).toBeNull();
  });

  it('los avisos de datos que faltan dicen el motivo en lenguaje llano', () => {
    render(
      <WarningsNotice
        warnings={[
          { code: 'missing_price', symbol: 'SAP' },
          { code: 'missing_fx_rate', symbol: 'EUR/USD', date: '2026-12-01' },
        ]}
      />,
    );
    const notice = screen.getByTestId('warnings-notice');
    expect(notice.textContent).toContain('Sin cotización de SAP');
    expect(notice.textContent).toContain('Falta el tipo de cambio EUR/USD del 1 dic 2026');
    expect(notice.textContent).toContain('no se inventa ni se cuenta como cero');
  });

  it('sin avisos no pinta nada', () => {
    const { container } = render(<WarningsNotice warnings={[]} />);
    expect(container.textContent).toBe('');
  });

  it('el error de la API ofrece reintentar', () => {
    const onRetry = vi.fn();
    render(<PortfolioError onRetry={onRetry} />);
    expect(screen.getByRole('alert').textContent).toContain('No se pudo cargar el portafolio');
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(onRetry).toHaveBeenCalled();
  });

  it('el portafolio vacío explica qué es y ofrece la primera operación', () => {
    const onAdd = vi.fn();
    render(<PortfolioEmpty onAdd={onAdd} />);
    expect(screen.getByTestId('portfolio-empty').textContent).toContain(
      'Aún no tienes operaciones',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Añadir la primera operación' }));
    expect(onAdd).toHaveBeenCalled();
  });
});
