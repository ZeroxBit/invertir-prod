// @vitest-environment jsdom
import type { InstrumentSummary } from '@invertir/shared';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SearchBox } from './search-box';

const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/' }));

const searchInstruments = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  searchInstruments,
}));

const MSFT: InstrumentSummary = {
  symbol: 'MSFT',
  name: 'Microsoft Corporation',
  exchange: 'NASDAQ',
  type: 'stock',
  currency: 'USD',
  micCode: 'XNGS',
};

beforeEach(() => {
  vi.useFakeTimers();
  router.push.mockReset();
  searchInstruments.mockReset();
  searchInstruments.mockResolvedValue({ results: [MSFT] });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function search(text: string) {
  fireEvent.change(screen.getByRole('combobox'), { target: { value: text } });
  await act(() => vi.advanceTimersByTimeAsync(300));
}

describe('SearchBox con onSelect', () => {
  it('entrega el resultado elegido y NO navega a su ficha', async () => {
    const onSelect = vi.fn();
    const onNavigate = vi.fn();
    render(<SearchBox variant="panel" onSelect={onSelect} onNavigate={onNavigate} />);

    await search('msft');
    fireEvent.click(screen.getByRole('option', { name: /MSFT/ }));

    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(MSFT);
    expect(router.push).not.toHaveBeenCalled();
    expect(onNavigate).toHaveBeenCalledTimes(1);
  });

  it('con Intro elige el primer resultado y limpia el campo', async () => {
    const onSelect = vi.fn();
    render(<SearchBox variant="panel" onSelect={onSelect} />);

    await search('msft');
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });

    expect(onSelect).toHaveBeenCalledWith(MSFT);
    expect((screen.getByRole('combobox') as HTMLInputElement).value).toBe('');
    expect(router.push).not.toHaveBeenCalled();
  });

  it('sin onSelect sigue navegando a la ficha (la cabecera no cambia)', async () => {
    render(<SearchBox variant="header" />);

    await search('msft');
    fireEvent.click(screen.getByRole('option', { name: /MSFT/ }));

    expect(router.push).toHaveBeenCalledWith('/instrumento/MSFT');
  });
});
