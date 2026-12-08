// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeAlert, makeAlertsResponse } from '@/lib/alerts/test-utils';
import AlertasPage, { metadata } from './page';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/alertas',
}));
vi.mock('@/lib/alerts/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/alerts/api')>()),
  getAlerts: vi.fn(async () => makeAlertsResponse([makeAlert(1)])),
}));

afterEach(cleanup);

describe('/alertas', () => {
  it('tiene título propio para la pestaña del navegador', () => {
    expect(metadata.title).toBe('Alertas');
  });

  it('pinta el encabezado y las alertas del usuario (los datos se piden desde el navegador)', async () => {
    render(<AlertasPage />);

    expect(screen.getByRole('heading', { level: 1, name: 'Alertas' })).toBeTruthy();
    expect(await screen.findByText('Precio por encima de 200 USD')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Nueva alerta' })).toBeTruthy();
  });

  it('funciona sin proveedor de avisos: el historial queda vacío en lugar de romperse', async () => {
    render(<AlertasPage />);

    expect(await screen.findByText(/Todavía no se ha disparado ninguna alerta/)).toBeTruthy();
  });
});
