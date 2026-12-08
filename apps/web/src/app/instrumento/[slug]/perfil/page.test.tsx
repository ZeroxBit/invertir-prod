// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeForex, makeInstrument } from '@/components/instrument/test-fixtures';
import {
  makeEmptyOverview,
  makeOverview,
  makeProfile,
} from '@/components/fundamentals/test-fixtures';
import { ApiError, getFundamentals, getInstrument } from '@/lib/api';
import PerfilPage, { generateMetadata } from './page';

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
  useRouter: () => ({ refresh: vi.fn() }),
}));

vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getInstrument: vi.fn(),
  getFundamentals: vi.fn(),
}));

const getInstrumentMock = vi.mocked(getInstrument);
const getFundamentalsMock = vi.mocked(getFundamentals);

async function renderPage(slug = 'AMD') {
  const element = await PerfilPage({ params: Promise.resolve({ slug }) });
  return render(element as ReactElement);
}

const rowValue = (label: string) =>
  screen.getByText(label, { selector: 'dt' }).nextElementSibling as HTMLElement;

beforeEach(() => {
  getInstrumentMock
    .mockReset()
    .mockResolvedValue(makeInstrument({ symbol: 'AMD', name: 'Advanced Micro Devices' }));
  getFundamentalsMock.mockReset().mockResolvedValue(makeOverview('ready'));
});

afterEach(cleanup);

describe('Perfil', () => {
  it('el título nombra el símbolo', async () => {
    expect((await generateMetadata({ params: Promise.resolve({ slug: 'AMD' }) })).title).toBe(
      'Perfil de AMD',
    );
  });

  it.each([
    ['un ETF', makeInstrument({ symbol: 'SPY', type: 'etf' }), 'SPY'],
    ['una divisa', makeForex(), 'EUR_USD'],
  ])(
    'en %s dice que solo las acciones tienen datos fundamentales',
    async (_n, instrument, slug) => {
      getInstrumentMock.mockResolvedValue(instrument);
      await renderPage(slug);

      expect(screen.getByRole('note').textContent).toContain(
        'Solo las acciones presentan datos fundamentales',
      );
      expect(getFundamentalsMock).not.toHaveBeenCalled();
    },
  );

  it('pide el estado de los fundamentales sin caché y muestra el perfil', async () => {
    await renderPage();

    expect(getFundamentalsMock).toHaveBeenCalledWith('AMD', { cache: 'no-store' });
    expect(screen.getByRole('heading', { level: 2, name: 'Perfil' })).toBeTruthy();
    expect(rowValue('Nombre legal').textContent).toBe('ADVANCED MICRO DEVICES INC');
    expect(rowValue('Cierre del año fiscal').textContent).toBe('26 de diciembre');
  });

  it('la web inválida no se enlaza (el resto del perfil sí se muestra)', async () => {
    getFundamentalsMock.mockResolvedValue(
      makeOverview('ready', { profile: makeProfile({ website: 'javascript:alert(1)' }) }),
    );
    await renderPage();

    expect(screen.queryByText('Sitio web', { selector: 'dt' })).toBeNull();
    expect(rowValue('Nombre legal').textContent).toBe('ADVANCED MICRO DEVICES INC');
    for (const link of screen.getAllByRole('link')) {
      expect(link.getAttribute('href')).not.toMatch(/^javascript:/i);
    }
  });

  it('los enlaces externos llevan rel="noopener noreferrer"', async () => {
    await renderPage();

    for (const link of screen.getAllByRole('link')) {
      expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    }
    expect(screen.getAllByRole('link')).toHaveLength(2);
  });
});

describe('Perfil: estados de carga', () => {
  it.each(['pending', 'loading'] as const)('%s sin perfil: descarga de la SEC', async (status) => {
    getFundamentalsMock.mockResolvedValue(makeEmptyOverview(status));
    await renderPage();

    expect(screen.getByRole('status').textContent).toContain('Descargando los informes de la SEC…');
  });

  it('con perfil se muestra aunque se esté actualizando', async () => {
    getFundamentalsMock.mockResolvedValue(makeOverview('loading'));
    await renderPage();

    expect(screen.getByText('ADVANCED MICRO DEVICES INC')).toBeTruthy();
    expect(screen.getByText('Actualizando los informes de la SEC…')).toBeTruthy();
  });

  it('unavailable: el mensaje de la API', async () => {
    getFundamentalsMock.mockResolvedValue(
      makeEmptyOverview('unavailable', 'La SEC no tiene esta empresa.'),
    );
    await renderPage();

    expect(screen.getByText('La SEC no tiene esta empresa.')).toBeTruthy();
  });

  it('error: mensaje y reintento', async () => {
    getFundamentalsMock.mockResolvedValue(makeEmptyOverview('error', 'Fallo.'));
    await renderPage();

    expect(screen.getByRole('alert').textContent).toContain('Fallo.');
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeTruthy();
  });

  it('si la API no responde: tarjeta de error', async () => {
    getFundamentalsMock.mockRejectedValue(new ApiError(500));
    await renderPage();

    expect(screen.getByRole('alert').textContent).toContain(
      'No se pudieron cargar los datos fundamentales',
    );
  });
});
