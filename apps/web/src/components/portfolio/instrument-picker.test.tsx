// @vitest-environment jsdom
import type { InstrumentSummary } from '@invertir/shared';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InstrumentPicker } from './instrument-picker';
import { AAPL, BTC, EURUSD } from './test-fixtures';

const searchInstruments = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  searchInstruments,
}));

const INDEX: InstrumentSummary = {
  symbol: 'SPX',
  name: 'S&P 500',
  exchange: 'INDEX',
  type: 'index',
  currency: 'USD',
};

beforeEach(() => {
  searchInstruments.mockReset();
  searchInstruments.mockResolvedValue({ results: [EURUSD, INDEX, AAPL, BTC] });
});

afterEach(cleanup);

function Harness({ initial = null }: { initial?: InstrumentSummary | null }) {
  const [value, setValue] = useState<InstrumentSummary | null>(initial);
  return <InstrumentPicker id="picker" value={value} onChange={setValue} />;
}

const box = () => screen.getByRole('combobox');

async function search(text: string) {
  fireEvent.focus(box());
  fireEvent.change(box(), { target: { value: text } });
  return screen.findAllByRole('option');
}

describe('InstrumentPicker', () => {
  it('solo ofrece acciones, ETF y cripto: no divisas ni índices', async () => {
    render(<Harness />);
    const options = await search('a');
    expect(options.map((option) => option.textContent)).toEqual([
      expect.stringContaining('AAPL'),
      expect.stringContaining('BTC/USD'),
    ]);
    expect(screen.getByText('Solo acciones, ETF y cripto.')).toBeTruthy();
  });

  it('con el teclado: flechas para moverse y Enter para elegir sin enviar el formulario', async () => {
    const submitted = vi.fn((event: React.FormEvent) => event.preventDefault());
    render(
      <form onSubmit={submitted}>
        <Harness />
      </form>,
    );
    await search('a');

    fireEvent.keyDown(box(), { key: 'ArrowDown' });
    fireEvent.keyDown(box(), { key: 'ArrowDown' });
    expect(box().getAttribute('aria-activedescendant')).toBe(screen.getAllByRole('option')[1]!.id);
    fireEvent.keyDown(box(), { key: 'Enter' });

    expect(screen.getByTestId('picked-instrument').textContent).toContain('BTC/USD');
    expect(submitted).not.toHaveBeenCalled();
  });

  it('Enter sin moverse elige la primera opción', async () => {
    render(<Harness />);
    await search('a');
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(screen.getByTestId('picked-instrument').textContent).toContain('AAPL');
  });

  it('un clic elige y "Cambiar" vuelve al campo de búsqueda', async () => {
    render(<Harness />);
    const options = await search('a');
    fireEvent.click(options[0]!);
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.getByTestId('picked-instrument').textContent).toContain('Apple Inc.');

    fireEvent.click(screen.getByRole('button', { name: 'Cambiar instrumento (ahora AAPL)' }));
    expect(screen.getByRole('combobox')).toBeTruthy();
  });

  it('Escape cierra la lista sin cerrar el diálogo que lo contenga', async () => {
    const outer = vi.fn();
    render(
      <div onKeyDown={outer}>
        <Harness />
      </div>,
    );
    await search('a');
    fireEvent.keyDown(box(), { key: 'Escape' });
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    expect(outer).not.toHaveBeenCalled();
  });

  it('si no hay nada de eso entre los resultados, lo dice', async () => {
    searchInstruments.mockResolvedValue({ results: [EURUSD, INDEX] });
    render(<Harness />);
    fireEvent.focus(box());
    fireEvent.change(box(), { target: { value: 'eur' } });
    expect(await screen.findByText('Sin resultados entre acciones, ETF y cripto.')).toBeTruthy();
  });

  it('si la búsqueda falla, lo dice', async () => {
    searchInstruments.mockRejectedValue(new Error('caída'));
    render(<Harness />);
    fireEvent.focus(box());
    fireEvent.change(box(), { target: { value: 'aapl' } });
    expect(await screen.findByText('No se pudo buscar. Inténtalo de nuevo.')).toBeTruthy();
  });

  it('con un instrumento ya elegido lo enseña con su divisa', () => {
    render(<Harness initial={AAPL} />);
    expect(screen.getByTestId('picked-instrument').textContent).toContain('NASDAQ · USD');
  });

  it('enseña el error enlazado al campo', () => {
    render(
      <InstrumentPicker
        id="picker"
        value={null}
        onChange={() => {}}
        error="Elige el instrumento"
      />,
    );
    const input = box();
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(input.getAttribute('aria-describedby')!)?.textContent).toBe(
      'Elige el instrumento',
    );
  });
});
