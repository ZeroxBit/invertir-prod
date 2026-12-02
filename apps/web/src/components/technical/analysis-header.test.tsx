// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AnalysisHeader, currencyNote } from './analysis-header';
import { makeAnalysis } from './test-fixtures';

afterEach(cleanup);

const aapl = { symbol: 'AAPL', type: 'stock', currency: 'USD' } as const;

describe('AnalysisHeader', () => {
  it('muestra "Análisis técnico · Diario" como encabezado de la sección', () => {
    render(<AnalysisHeader instrument={aapl} interval="1d" analysis={makeAnalysis()} />);

    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Análisis técnico · Diario');
  });

  it.each([
    ['5m', 'Análisis técnico · 5 min'],
    ['4h', 'Análisis técnico · 4 h'],
    ['1w', 'Análisis técnico · Semanal'],
    ['1M', 'Análisis técnico · Mensual'],
  ] as const)('con la temporalidad %s dice "%s"', (interval, title) => {
    render(<AnalysisHeader instrument={aapl} interval={interval} analysis={makeAnalysis()} />);

    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(title);
  });

  it('muestra la última vela, el precio usado y el número de velas', () => {
    render(<AnalysisHeader instrument={aapl} interval="1d" analysis={makeAnalysis()} />);

    expect(screen.getByText('Última vela:').nextElementSibling?.textContent).toBe('1 dic 2026');
    expect(screen.getByText('Precio usado:').nextElementSibling?.textContent).toBe('353.20');
    expect(screen.getByText('Velas:').nextElementSibling?.textContent).toBe('250');
  });

  it('la última vela diaria es la fecha de la sesión en UTC (no el día anterior en hora local)', () => {
    // 00:00 UTC del 1 de diciembre son las 18:00 del 30 de noviembre en México.
    const { container } = render(
      <AnalysisHeader
        instrument={aapl}
        interval="1w"
        analysis={makeAnalysis({ asOf: '2026-11-30T00:00:00.000Z' })}
      />,
    );

    const time = container.querySelector('time');
    expect(time?.textContent).toBe('30 nov 2026');
    expect(time?.getAttribute('datetime')).toBe('2026-11-30T00:00:00.000Z');
  });

  it('una temporalidad intradía muestra la hora con LocalTime (zona del navegador)', () => {
    const { container } = render(
      <AnalysisHeader
        instrument={aapl}
        interval="1h"
        analysis={makeAnalysis({ asOf: '2026-12-01T14:00:00.000Z' })}
      />,
    );

    const time = container.querySelector('time');
    expect(time?.getAttribute('datetime')).toBe('2026-12-01T14:00:00.000Z');
    // LocalTime siempre indica la zona (GMT-6, UTC…), una fecha de sesión no.
    expect(time?.textContent).toMatch(/\d{2}:\d{2}/);
  });

  it('el precio de una divisa lleva 5 decimales', () => {
    render(
      <AnalysisHeader
        instrument={{ symbol: 'EUR/USD', type: 'forex', currency: 'USD' }}
        interval="1d"
        analysis={makeAnalysis({ price: 1.08058 })}
      />,
    );

    expect(screen.getByText('Precio usado:').nextElementSibling?.textContent).toBe('1.08058');
  });

  it('muestra siempre el aviso de que no es una recomendación de inversión', () => {
    render(<AnalysisHeader instrument={aapl} interval="1d" analysis={null} />);

    expect(
      within(screen.getByRole('note')).getByText(
        'Indicadores automáticos con fines informativos; no son una recomendación de inversión.',
      ),
    ).toBeTruthy();
  });

  it('sin análisis o sin velas no muestra los datos de la última vela', () => {
    const { rerender } = render(<AnalysisHeader instrument={aapl} interval="1d" analysis={null} />);
    expect(screen.queryByText('Última vela:')).toBeNull();

    rerender(
      <AnalysisHeader
        instrument={aapl}
        interval="1d"
        analysis={makeAnalysis({ available: false, asOf: null, price: null, candles: 0 })}
      />,
    );
    expect(screen.queryByText('Última vela:')).toBeNull();
  });
});

describe('currencyNote', () => {
  it('indica la divisa de los precios', () => {
    expect(currencyNote({ type: 'stock', currency: 'USD' })).toBe('Precios en USD.');
    expect(currencyNote({ type: 'etf', currency: 'EUR' })).toBe('Precios en EUR.');
  });

  it('GBX son peniques de libra y las divisas son tipos de cambio', () => {
    expect(currencyNote({ type: 'etf', currency: 'GBX' })).toBe(
      'Precios en GBX (peniques de libra).',
    );
    expect(currencyNote({ type: 'forex', currency: 'USD' })).toBe('Tipos de cambio.');
  });
});
