// @vitest-environment jsdom
import type { InstrumentSummary } from '@invertir/shared';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeAlert, makeAlertsResponse } from '@/lib/alerts/test-utils';
import { CreateAlertButton } from './create-alert-button';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/',
}));
const api = vi.hoisted(() => ({
  getAlerts: vi.fn(),
  createAlert: vi.fn(),
  previewAlert: vi.fn(),
}));
vi.mock('@/lib/alerts/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/alerts/api')>()),
  ...api,
}));

const AAPL: InstrumentSummary = {
  symbol: 'AAPL',
  name: 'Apple Inc.',
  exchange: 'NASDAQ',
  type: 'stock',
  currency: 'USD',
};

beforeEach(() => {
  api.getAlerts.mockReset();
  api.getAlerts.mockImplementation(async () => makeAlertsResponse([]));
  api.createAlert.mockReset();
  api.previewAlert.mockReset();
  api.previewAlert.mockResolvedValue({ value: 190, reference: 200, met: false, at: null });
});

afterEach(cleanup);

describe('CreateAlertButton', () => {
  it.each(['index', 'commodity', 'bond'] as const)('no se pinta con %s', (type) => {
    const { container } = render(<CreateAlertButton instrument={{ ...AAPL, type }} />);

    expect(container.firstChild).toBeNull();
    expect(api.getAlerts).not.toHaveBeenCalled();
  });

  it.each(['stock', 'etf', 'forex', 'crypto'] as const)('se pinta con %s', (type) => {
    render(<CreateAlertButton instrument={{ ...AAPL, type }} />);

    expect(screen.getByRole('button', { name: 'Crear alerta' }).getAttribute('aria-haspopup')).toBe(
      'dialog',
    );
  });

  it('pide solo las alertas de su símbolo', async () => {
    render(<CreateAlertButton instrument={{ ...AAPL, symbol: 'EUR/USD', type: 'forex' }} />);

    await waitFor(() => expect(api.getAlerts).toHaveBeenCalledWith('EUR/USD', expect.anything()));
  });

  it('tras crear una alerta cierra el diálogo, lo confirma y actualiza el número de activas', async () => {
    render(<CreateAlertButton instrument={AAPL} />);
    await waitFor(() => expect(api.getAlerts).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('active-alerts')).toBeNull();
    api.createAlert.mockResolvedValue(makeAlert(5));
    api.getAlerts.mockImplementation(async () => makeAlertsResponse([makeAlert(5)]));

    fireEvent.click(screen.getByRole('button', { name: 'Crear alerta' }));
    fireEvent.change(screen.getByLabelText('Precio (USD)'), { target: { value: '200' } });
    await act(async () => {
      fireEvent.click(
        within(screen.getByRole('dialog')).getByRole('button', { name: 'Crear alerta' }),
      );
    });

    expect(api.createAlert).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('Alerta creada.')).toBeTruthy();
    expect((await screen.findByTestId('active-alerts')).textContent).toBe('1 alerta activa');
  });

  it('si la alerta queda en espera lo dice al crearla', async () => {
    render(<CreateAlertButton instrument={AAPL} />);
    api.createAlert.mockResolvedValue(makeAlert(5, { armed: false }));

    fireEvent.click(screen.getByRole('button', { name: 'Crear alerta' }));
    fireEvent.change(screen.getByLabelText('Precio (USD)'), { target: { value: '100' } });
    await act(async () => {
      fireEvent.click(
        within(screen.getByRole('dialog')).getByRole('button', { name: 'Crear alerta' }),
      );
    });

    expect(
      screen.getByText('Alerta creada. La condición ya se cumple: queda en espera.'),
    ).toBeTruthy();
  });
});
