// @vitest-environment jsdom
import type { InstrumentSummary } from '@invertir/shared';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CompareMenu } from './compare-menu';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/',
}));
const searchInstruments = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  searchInstruments,
}));

const item = (symbol: string, name = `${symbol} Inc.`): InstrumentSummary => ({
  symbol,
  name,
  exchange: 'NASDAQ',
  type: 'stock',
  currency: 'USD',
});

beforeEach(() => {
  vi.useFakeTimers();
  searchInstruments.mockReset();
  searchInstruments.mockImplementation(async (query: string) => ({
    results: [item(query.toUpperCase())],
  }));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const trigger = () => screen.getByRole('button', { name: /Comparar/ });
async function search(text: string) {
  fireEvent.change(screen.getByRole('combobox'), { target: { value: text } });
  await act(() => vi.advanceTimersByTimeAsync(300));
}

function setup(symbols: string[] = []) {
  const onAdd = vi.fn();
  render(<CompareMenu main="AAPL" symbols={symbols} onAdd={onAdd} />);
  return onAdd;
}

describe('CompareMenu', () => {
  it('es un botón que abre un diálogo con el buscador, con el foco en el campo', () => {
    setup();
    expect(trigger().getAttribute('aria-haspopup')).toBe('dialog');
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(trigger());

    expect(screen.getByRole('dialog', { name: 'Comparar con otro símbolo' })).toBeTruthy();
    expect(trigger().getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(screen.getByRole('combobox'));
  });

  it('elegir un resultado lo añade, cierra el diálogo, devuelve el foco y lo anuncia', async () => {
    const onAdd = setup();
    fireEvent.click(trigger());

    await search('msft');
    fireEvent.click(screen.getByRole('option', { name: /MSFT/ }));

    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onAdd.mock.calls[0]?.[0]).toMatchObject({ symbol: 'MSFT' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger());
    expect(screen.getByRole('status').textContent).toBe('MSFT añadido a la comparación');
  });

  it('no deja añadir el símbolo principal ni uno repetido, y lo explica sin cerrar', async () => {
    const onAdd = setup(['MSFT']);
    fireEvent.click(trigger());

    await search('aapl');
    fireEvent.click(screen.getByRole('option', { name: /AAPL/ }));
    expect(screen.getByRole('alert').textContent).toBe('AAPL es el símbolo principal del gráfico');

    await search('msft');
    fireEvent.click(screen.getByRole('option', { name: /MSFT/ }));
    expect(screen.getByRole('alert').textContent).toBe('Ya comparas MSFT');

    expect(onAdd).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('con 3 comparados explica que hay que quitar alguno y no ofrece el buscador', () => {
    setup(['MSFT', 'SPY', 'QQQ']);

    fireEvent.click(trigger());

    expect(screen.getByRole('note').textContent).toBe(
      'Máximo 3 símbolos: quita alguno para añadir otro.',
    );
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('el botón muestra cuántos se comparan', () => {
    setup(['MSFT', 'SPY']);

    expect(trigger().textContent).toContain('2');
  });

  it('Escape cierra el diálogo y devuelve el foco al botón', () => {
    setup();
    fireEvent.click(trigger());

    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' });

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  it('un clic fuera lo cierra', () => {
    setup();
    fireEvent.click(trigger());

    fireEvent.pointerDown(document.body);

    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('un clic en el botón con el diálogo abierto lo cierra', () => {
    setup();
    fireEvent.click(trigger());
    fireEvent.click(trigger());

    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
