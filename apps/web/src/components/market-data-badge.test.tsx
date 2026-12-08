// @vitest-environment jsdom
import type { ApiHealthResult } from '@/lib/api-health';
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MarketDataBadge } from './market-data-badge';

vi.mock('next/server', () => ({ connection: vi.fn(async () => undefined) }));

const getApiHealth = vi.hoisted(() => vi.fn<() => Promise<ApiHealthResult>>());
vi.mock('@/lib/api-health', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-health')>()),
  getApiHealth,
}));

const health = (marketDataKind?: 'mock' | 'real' | null): ApiHealthResult => ({
  state: 'online',
  health: {
    status: 'ok',
    timestamp: '2026-12-07T10:00:00.000Z',
    uptimeSeconds: 10,
    services: { database: 'up', redis: 'up' },
    ...(marketDataKind === undefined ? {} : { marketDataKind }),
  },
});

async function renderBadge(props: Parameters<typeof MarketDataBadge>[0] = {}) {
  const element = await MarketDataBadge(props);
  return render((element ?? <></>) as ReactElement);
}

beforeEach(() => {
  getApiHealth.mockReset();
});

afterEach(cleanup);

describe('MarketDataBadge', () => {
  it('con marketDataKind = mock pinta "Precios simulados" con su explicación', async () => {
    getApiHealth.mockResolvedValue(health('mock'));
    await renderBadge();

    expect(screen.getByRole('button', { name: 'Precios simulados' })).toBeTruthy();
    expect(screen.getByRole('tooltip', { hidden: true }).textContent).toBe(
      'Las cotizaciones y los gráficos de precios son datos de prueba. Los datos fundamentales son reales.',
    );
  });

  it('con marketDataKind = real no pinta nada', async () => {
    getApiHealth.mockResolvedValue(health('real'));
    const { container } = await renderBadge();

    expect(container.innerHTML).toBe('');
  });

  it('con marketDataKind = null o ausente (API antigua) no pinta nada', async () => {
    getApiHealth.mockResolvedValue(health(null));
    expect((await renderBadge()).container.innerHTML).toBe('');
    cleanup();

    getApiHealth.mockResolvedValue(health());
    expect((await renderBadge()).container.innerHTML).toBe('');
  });

  it('con la API caída (offline) no pinta nada y no rompe', async () => {
    getApiHealth.mockResolvedValue({ state: 'offline', health: null });
    const { container } = await renderBadge();

    expect(container.innerHTML).toBe('');
  });

  it('con la API degradada pero respondiendo mock, sí lo pinta', async () => {
    const degraded = health('mock');
    getApiHealth.mockResolvedValue({
      state: 'degraded',
      health: {
        ...degraded.health!,
        status: 'degraded',
        services: { database: 'up', redis: 'down' },
      },
    });
    await renderBadge();

    expect(screen.getByRole('button', { name: 'Precios simulados' })).toBeTruthy();
  });

  it('reutiliza la consulta de salud compartida (una sola llamada a getApiHealth)', async () => {
    getApiHealth.mockResolvedValue(health('mock'));
    await renderBadge();

    expect(getApiHealth).toHaveBeenCalledTimes(1);
  });

  it('pasa la alineación y las clases a la insignia', async () => {
    getApiHealth.mockResolvedValue(health('mock'));
    await renderBadge({ align: 'end', className: 'mt-2' });

    expect(screen.getByTestId('simulated-prices').className).toContain('mt-2');
    expect(screen.getByRole('tooltip', { hidden: true }).className).toContain('sm:right-0');
  });

  it('pide a Next que no lo prerenderice en el build (connection)', async () => {
    const { connection } = await import('next/server');
    getApiHealth.mockResolvedValue(health('mock'));
    await renderBadge();

    expect(connection).toHaveBeenCalled();
  });
});
