// @vitest-environment jsdom
import type { PortfolioTotals } from '@invertir/shared';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PortfolioSummary } from './summary';
import { makePortfolio } from './test-fixtures';

afterEach(cleanup);

const NBSP = ' ';
const totals = makePortfolio().totals;

describe('PortfolioSummary', () => {
  it('muestra valor total, ganancia del día y ganancia total con signo e importe y porcentaje', () => {
    render(<PortfolioSummary totals={totals} currency="USD" />);

    expect(screen.getByTestId('total-value').textContent).toContain(`USD${NBSP}2,640.00`);
    const day = screen.getByTestId('day-gain');
    expect(day.textContent).toContain(`+USD${NBSP}20.00 (+0.76%)`);
    const total = screen.getByTestId('total-gain');
    expect(total.textContent).toContain(`+USD${NBSP}340.00 (+14.78%)`);
    expect(total.querySelector('[data-trend="up"]')).not.toBeNull();
  });

  it('las ganancias pueden partir el porcentaje a una segunda línea y las tarjetas no se salen (cifras de 7 dígitos)', () => {
    const { container } = render(
      <PortfolioSummary
        totals={{ ...totals, totalGain: 1_234_567.89, totalGainPercent: 0.1669 }}
        currency="MXN"
      />,
    );

    const gain = screen.getByTestId('total-gain').querySelector('[data-trend]')!;
    expect(gain.className).not.toContain('whitespace-nowrap');
    const parts = [...gain.querySelectorAll('.whitespace-nowrap')].map((part) => part.textContent);
    expect(parts).toEqual([`+MXN${NBSP}1,234,567.89`, '(+16.69%)']);
    expect(gain.querySelector('.flex-wrap')).not.toBeNull();
    // Una columna en el móvil, dos desde 640 px (el valor total ocupa la fila) y tres desde 1024 px:
    // entre 640 y 1000 px una tarjeta de un tercio no cabía.
    const grid = container.querySelector('[data-testid="total-value"]')!.parentElement!;
    expect(grid.className).toContain('grid-cols-1');
    expect(grid.className).toContain('sm:grid-cols-2');
    expect(grid.className).toContain('lg:grid-cols-3');
    expect(grid.className).not.toContain('sm:grid-cols-3');
  });

  it('una pérdida lleva signo menos y la señal de "Baja"', () => {
    render(
      <PortfolioSummary
        totals={{
          ...totals,
          dayGain: -50,
          dayGainPercent: -0.02,
          totalGain: -10,
          totalGainPercent: -0.004,
        }}
        currency="USD"
      />,
    );
    const day = screen.getByTestId('day-gain');
    expect(day.textContent).toContain(`-USD${NBSP}50.00 (-2.00%)`);
    expect(day.textContent).toContain('Baja');
    expect(screen.getByTestId('total-gain').textContent).toContain('-0.40%');
  });

  it('en segundo plano: costo, capital neto aportado, no realizada, realizada y dividendos', () => {
    render(<PortfolioSummary totals={totals} currency="USD" />);
    const secondary = screen.getByTestId('secondary-totals');
    const terms = within(secondary)
      .getAllByRole('term')
      .map((term) => term.firstChild?.textContent);
    expect(terms).toEqual([
      'Costo',
      'Capital neto aportado',
      'Ganancia no realizada',
      'Ganancia realizada',
      'Dividendos',
    ]);
    expect(secondary.textContent).toContain(`USD${NBSP}2,300.00`);
  });

  it('explica con palabras simples "capital neto aportado" y "no realizada"', () => {
    render(<PortfolioSummary totals={totals} currency="USD" />);
    for (const term of ['Capital neto aportado', 'Ganancia no realizada']) {
      const button = screen.getByRole('button', { name: `Qué es: ${term}` });
      const text = document.getElementById(button.getAttribute('aria-describedby')!)?.textContent;
      expect(text?.length).toBeGreaterThan(40);
    }
    const capital = screen.getByRole('button', { name: 'Qué es: Capital neto aportado' });
    expect(
      document.getElementById(capital.getAttribute('aria-describedby')!)?.textContent,
    ).toContain('compras menos tus ventas');
  });

  it('un total que falta es "Sin dato", nunca cero, y lo explica', () => {
    const missing: PortfolioTotals = {
      ...totals,
      value: null,
      cost: null,
      unrealizedGain: null,
      totalGain: null,
      totalGainPercent: null,
      dayGain: null,
      dayGainPercent: null,
    };
    render(<PortfolioSummary totals={missing} currency="USD" />);

    expect(screen.getByTestId('total-value').textContent).toContain('Sin dato');
    expect(screen.getByTestId('day-gain').textContent).toContain('Sin dato');
    expect(screen.getByTestId('total-gain').textContent).toContain('Sin dato');
    expect(screen.getByTestId('total-value').textContent).not.toMatch(/\d/);
    expect(screen.getByTestId('secondary-totals').textContent).toContain('Sin dato');
    const cost = screen.getByRole('button', { name: 'Qué es: Costo' });
    expect(document.getElementById(cost.getAttribute('aria-describedby')!)?.textContent).toContain(
      'Falta algún dato',
    );
  });

  it('usa la divisa base elegida', () => {
    render(<PortfolioSummary totals={{ ...totals, value: 50000 }} currency="MXN" />);
    expect(screen.getByTestId('total-value').textContent).toContain(`MXN${NBSP}50,000.00`);
  });
});
