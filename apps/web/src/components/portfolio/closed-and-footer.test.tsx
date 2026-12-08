// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ClosedPositionsSection } from './closed-positions';
import { PortfolioFooterNotes, describeFxRate, describeQuoteInterval } from './footer-notes';
import { MockDataNotice, PortfolioEmpty, PortfolioError, WarningsNotice } from './notices';
import type { PortfolioWarning } from '@invertir/shared';
import { NO_DATA } from '@/lib/portfolio/format';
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

  describe('avisos de datos que faltan: una viñeta por tipo, sin repetir el encabezado', () => {
    const items = () => [...screen.getByTestId('warnings-notice').querySelectorAll('li')];
    const price = (symbol: string): PortfolioWarning => ({ code: 'missing_price', symbol });

    it('con un solo símbolo, en singular', () => {
      render(<WarningsNotice warnings={[price('SAP')]} />);

      expect(items()).toHaveLength(1);
      expect(items()[0]?.textContent).toBe(
        'Sin cotización: SAP. No se puede calcular su valor ni sus ganancias.',
      );
    });

    it('con dos símbolos los une con "y" y habla en plural', () => {
      render(<WarningsNotice warnings={[price('AAPL'), price('CSPX.L')]} />);

      expect(items()).toHaveLength(1);
      expect(items()[0]?.textContent).toBe(
        'Sin cotización: AAPL y CSPX.L. No se pueden calcular sus valores ni sus ganancias.',
      );
    });

    it('cuatro posiciones sin cotización son UNA viñeta, sin repetir el encabezado', () => {
      render(
        <WarningsNotice
          warnings={[price('AAPL'), price('CSPX.L'), price('EQQQ.L'), price('SXR8.DE')]}
        />,
      );

      expect(items()).toHaveLength(1);
      const text = items()[0]?.textContent ?? '';
      expect(text).toBe(
        'Sin cotización: AAPL, CSPX.L, EQQQ.L y SXR8.DE. No se pueden calcular sus valores ni sus ganancias.',
      );
      expect(text.match(/Sin cotización/g)).toHaveLength(1);
      // Solo el encabezado va en negritas.
      expect(items()[0]?.querySelector('.font-medium')?.textContent).toBe('Sin cotización:');
    });

    it('con códigos mezclados hay una viñeta por tipo, en el mismo orden siempre', () => {
      render(
        <WarningsNotice
          warnings={[
            { code: 'missing_history', symbol: 'SAP' },
            { code: 'missing_fx_rate', symbol: 'EUR/USD', date: '2026-12-01' },
            price('AAPL'),
            { code: 'missing_fx_rate', symbol: 'GBP/USD', date: '2026-12-02' },
            price('SAP'),
          ]}
        />,
      );

      expect(items().map((item) => item.getAttribute('data-code'))).toEqual([
        'missing_price',
        'missing_fx_rate',
        'missing_history',
      ]);
      expect(items().map((item) => item.textContent)).toEqual([
        'Sin cotización: AAPL y SAP. No se pueden calcular sus valores ni sus ganancias.',
        `Sin tipo de cambio: EUR/USD del 1 dic 2026 y GBP/USD del 2 dic 2026. Lo que depende de ellos aparece como «${NO_DATA}».`,
        'Sin historial: SAP. El gráfico puede tener huecos.',
      ]);
    });

    it('no pierde el par ni la fecha: un par con varias fechas las junta', () => {
      render(
        <WarningsNotice
          warnings={[
            { code: 'missing_fx_rate', symbol: 'EUR/USD', date: '2026-12-05' },
            { code: 'missing_fx_rate', symbol: 'EUR/USD', date: '2026-12-01' },
            { code: 'missing_fx_rate', symbol: 'EUR/USD', date: '2026-12-05' },
            { code: 'missing_history', symbol: 'SAP', date: '2026-11-03' },
            { code: 'missing_history', symbol: 'SAP', date: '2026-11-04' },
            { code: 'missing_history', symbol: 'SAP', date: '2026-11-09' },
          ]}
        />,
      );

      expect(items().map((item) => item.textContent)).toEqual([
        `Sin tipo de cambio: EUR/USD del 1 dic 2026 y del 5 dic 2026. Lo que depende de él aparece como «${NO_DATA}».`,
        'Sin historial: SAP (3 fechas, del 3 nov 2026 al 9 nov 2026). El gráfico puede tener huecos.',
      ]);
    });

    it('un tipo de cambio sin fecha o un símbolo sin fecha se escriben sin ella', () => {
      render(<WarningsNotice warnings={[{ code: 'missing_fx_rate', symbol: 'USD/MXN' }]} />);
      expect(items()[0]?.textContent).toContain(
        'Sin tipo de cambio: USD/MXN. Lo que depende de él',
      );
    });

    it('con 30 símbolos sigue siendo una viñeta y cada símbolo es indivisible para que la línea parta entre ellos', () => {
      const symbols = Array.from({ length: 30 }, (_, index) => `SYM${index + 1}.L`);
      render(<WarningsNotice warnings={symbols.map(price)} />);

      expect(items()).toHaveLength(1);
      const item = items()[0]!;
      expect(item.textContent).toContain('SYM1.L, SYM2.L, SYM3.L');
      expect(item.textContent).toContain('SYM29.L y SYM30.L. No se pueden calcular');
      const nowrap = [...item.querySelectorAll('.whitespace-nowrap')].map((el) => el.textContent);
      expect(nowrap).toEqual(symbols);
      expect(item.className).toContain('break-words');
    });

    it('mantiene la explicación general de que "Sin dato" no es un cero', () => {
      render(<WarningsNotice warnings={[price('SAP')]} />);
      expect(screen.getByTestId('warnings-notice').textContent).toContain(
        'no se inventa ni se cuenta como cero',
      );
    });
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
