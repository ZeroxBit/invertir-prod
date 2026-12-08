// @vitest-environment jsdom
import type { AllocationSlice } from '@invertir/shared';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AllocationSection, MAX_ALLOCATION_ROWS, groupSlices } from './allocation';
import { makePortfolio } from './test-fixtures';

afterEach(cleanup);

const slice = (index: number, weight: number): AllocationSlice => ({
  key: `K${index}`,
  label: `Activo ${index}`,
  value: weight * 1000,
  weight,
});

describe('groupSlices', () => {
  it('con 8 o menos las deja tal cual', () => {
    const slices = Array.from({ length: MAX_ALLOCATION_ROWS }, (_, index) => slice(index, 0.1));
    expect(groupSlices(slices)).toEqual(slices);
  });

  it('desde 9 deja las 7 mayores y junta el resto en "Otros"', () => {
    const slices = Array.from({ length: 10 }, (_, index) => slice(index, 0.1 - index * 0.005));
    const grouped = groupSlices(slices);
    expect(grouped).toHaveLength(MAX_ALLOCATION_ROWS);
    expect(grouped.slice(0, 7)).toEqual(slices.slice(0, 7));
    const others = grouped[7]!;
    expect(others.label).toBe('Otros (3)');
    expect(others.weight).toBeCloseTo(slices[7]!.weight + slices[8]!.weight + slices[9]!.weight);
    expect(others.value).toBeCloseTo(slices[7]!.value + slices[8]!.value + slices[9]!.value);
  });

  it('descarta las porciones vacías', () => {
    const slices = [slice(1, 0.5), { key: 'z', label: 'Cero', value: 0, weight: 0 }];
    expect(groupSlices(slices).map((item) => item.key)).toEqual(['K1']);
  });
});

describe('AllocationSection', () => {
  const allocation = makePortfolio().allocation;
  const rows = () => screen.getAllByTestId('allocation-row');

  it('empieza por activo, con el porcentaje escrito y no solo la barra', () => {
    render(<AllocationSection allocation={allocation} currency="USD" />);
    expect(screen.getByRole('radio', { name: 'Por activo' })).toHaveProperty('checked', true);
    expect(rows()).toHaveLength(2);
    expect(rows()[0]!.textContent).toContain('AAPL');
    expect(rows()[0]!.textContent).toContain('68.2%');
    expect(rows()[1]!.textContent).toContain('31.8%');
    const bar = rows()[0]!.querySelector<HTMLElement>('[style]');
    expect(bar?.style.width).toBe('68.18%');
  });

  it('cambia de agrupación: tipo, industria y divisa', () => {
    render(<AllocationSection allocation={allocation} currency="USD" />);

    fireEvent.click(screen.getByRole('radio', { name: 'Por tipo' }));
    expect(rows().map((row) => row.textContent)).toEqual([
      expect.stringContaining('Acciones'),
      expect.stringContaining('ETF'),
    ]);

    fireEvent.click(screen.getByRole('radio', { name: 'Por industria' }));
    expect(rows()[0]!.textContent).toContain('Tecnología');
    expect(rows()[1]!.textContent).toContain('Sin industria');

    fireEvent.click(screen.getByRole('radio', { name: 'Por divisa' }));
    expect(rows()[1]!.textContent).toContain('GBX');
  });

  it('con más de 8 porciones enseña "Otros"', () => {
    const many = Array.from({ length: 12 }, (_, index) => slice(index, 0.08));
    render(<AllocationSection allocation={{ ...allocation, byInstrument: many }} currency="USD" />);
    expect(rows()).toHaveLength(8);
    expect(rows()[7]!.textContent).toContain('Otros (5)');
    expect(rows()[7]!.textContent).toContain('40.0%');
  });

  it('sin datos lo dice', () => {
    render(
      <AllocationSection
        allocation={{ byInstrument: [], byType: [], byIndustry: [], byCurrency: [] }}
        currency="USD"
      />,
    );
    expect(screen.getByText('Sin datos para mostrar la distribución.')).toBeTruthy();
    expect(screen.queryAllByTestId('allocation-row')).toHaveLength(0);
  });
});
