// @vitest-environment jsdom
import { WS_EVENTS } from '@invertir/shared';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeForex, makeInstrument } from '@/components/instrument/test-fixtures';
import { ApiError, getInstrument } from '@/lib/api';
import { RealtimeClient, setRealtimeClient } from '@/lib/realtime';
import { FakeSocket, flushMicrotasks, makeQuote } from '@/lib/realtime/test-utils';
import InstrumentLayout, { generateMetadata } from './layout';

class NotFoundError extends Error {}

const pathname = vi.hoisted(() => ({ current: '/instrumento/AAPL' }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new NotFoundError('NEXT_NOT_FOUND');
  },
  usePathname: () => pathname.current,
}));

vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getInstrument: vi.fn(),
}));

const getInstrumentMock = vi.mocked(getInstrument);
const params = (slug: string) => Promise.resolve({ slug });

let socket: FakeSocket;

async function renderLayout(slug = 'AAPL') {
  const element = await InstrumentLayout({
    params: params(slug),
    children: <p>Contenido de la pestaña</p>,
  });
  return render(element as ReactElement);
}

beforeEach(() => {
  pathname.current = '/instrumento/AAPL';
  getInstrumentMock.mockReset();
  getInstrumentMock.mockResolvedValue(makeInstrument());
  socket = new FakeSocket();
  setRealtimeClient(new RealtimeClient({ createSocket: () => socket }));
});

afterEach(() => {
  cleanup();
  setRealtimeClient(null);
});

describe('InstrumentLayout: 404 y errores', () => {
  it('un slug inválido da 404 sin llamar a la API', async () => {
    await expect(renderLayout('no es un símbolo')).rejects.toThrow(NotFoundError);
    await expect(renderLayout('../x')).rejects.toThrow(NotFoundError);
    expect(getInstrumentMock).not.toHaveBeenCalled();
  });

  it('si la API responde 404, da 404', async () => {
    getInstrumentMock.mockRejectedValue(new ApiError(404));

    await expect(renderLayout('ZZZZ')).rejects.toThrow(NotFoundError);
  });

  it('otros errores (API caída) no se disfrazan de 404: llegan al límite de errores', async () => {
    const failure = new ApiError(0, null, { kind: 'network', message: 'No se pudo conectar' });
    getInstrumentMock.mockRejectedValue(failure);

    await expect(renderLayout()).rejects.toBe(failure);
  });
});

describe('InstrumentLayout: cabecera', () => {
  it('pide el instrumento sin caché y pinta la cabecera, el precio en vivo y el contenido', async () => {
    await renderLayout();

    expect(getInstrumentMock).toHaveBeenCalledWith('AAPL', { cache: 'no-store' });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('AAPL');
    expect(screen.getByText('Apple Inc.')).toBeTruthy();
    expect(screen.getByTestId('live-price').textContent?.replaceAll(' ', ' ')).toContain(
      'USD 353.20',
    );
    expect(screen.getByText('Contenido de la pestaña')).toBeTruthy();
  });

  it('un slug de un par se convierte en su símbolo (EUR_USD → EUR/USD)', async () => {
    getInstrumentMock.mockResolvedValue(makeForex());
    await renderLayout('eur_usd');

    expect(getInstrumentMock).toHaveBeenCalledWith('EUR/USD', { cache: 'no-store' });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('EUR/USD');
  });

  it('las insignias: cierre diario, sin seguimiento y vía ETF', async () => {
    getInstrumentMock.mockResolvedValue(
      makeInstrument({ symbol: 'SPY', type: 'etf', intraday: false, tracked: false }),
    );
    await renderLayout('SPY');

    expect(screen.getByText('Cierre diario')).toBeTruthy();
    expect(screen.getByText('Sin seguimiento')).toBeTruthy();
    expect(screen.getByText('S&P 500 vía ETF')).toBeTruthy();
  });

  it('el precio se actualiza por WebSocket', async () => {
    await renderLayout();
    await act(async () => {
      socket.receive('connect');
      await flushMicrotasks();
    });

    act(() => {
      socket.receive(WS_EVENTS.quote, makeQuote('AAPL', { price: 361.25, minutes: 5 }));
    });

    expect(screen.getByTestId('live-price').textContent?.replaceAll(' ', ' ')).toContain(
      'USD 361.25',
    );
  });
});

describe('InstrumentLayout: seguimiento', () => {
  it('un instrumento seguido no lleva el aviso', async () => {
    await renderLayout();

    expect(screen.queryByRole('note')).toBeNull();
  });

  it('uno no seguido muestra el aviso con TRACKED_SYMBOLS y el reinicio del worker', async () => {
    getInstrumentMock.mockResolvedValue(
      makeInstrument({ tracked: false, quote: null, stats: null }),
    );
    await renderLayout();

    const note = screen.getByRole('note');
    expect(
      [...note.querySelectorAll('p')].map((p) => (p.textContent ?? '').replace(/\s+/g, ' ')),
    ).toEqual([
      'Este instrumento no está en seguimiento: no hay cotizaciones ni velas.',
      'Para seguirlo, añádelo a TRACKED_SYMBOLS en el .env y reinicia el worker.',
    ]);
    expect(screen.getByText('Sin cotización disponible')).toBeTruthy();
  });
});

describe('InstrumentLayout: pestañas', () => {
  const tabs = () => within(screen.getByRole('navigation', { name: 'Secciones de AAPL' }));

  it('Resumen, Gráfico, Análisis técnico e Históricos, con las rutas de la ficha', async () => {
    await renderLayout();

    expect(
      tabs()
        .getAllByRole('link')
        .map((link) => [link.textContent, link.getAttribute('href')]),
    ).toEqual([
      ['Resumen', '/instrumento/AAPL'],
      ['Gráfico', '/instrumento/AAPL/grafico'],
      ['Análisis técnico', '/instrumento/AAPL/tecnico'],
      ['Históricos', '/instrumento/AAPL/historicos'],
    ]);
  });

  it.each([
    ['/instrumento/AAPL', 'Resumen'],
    ['/instrumento/AAPL/grafico', 'Gráfico'],
    ['/instrumento/AAPL/tecnico', 'Análisis técnico'],
    ['/instrumento/AAPL/historicos', 'Históricos'],
  ])('en %s la pestaña activa es %s (y solo esa)', async (path, label) => {
    pathname.current = path;
    await renderLayout();

    const current = tabs()
      .getAllByRole('link')
      .filter((link) => link.getAttribute('aria-current') === 'page');
    expect(current.map((link) => link.textContent)).toEqual([label]);
  });

  it('las rutas de un par usan el slug (EUR_USD)', async () => {
    getInstrumentMock.mockResolvedValue(makeForex());
    await renderLayout('EUR_USD');

    const nav = within(screen.getByRole('navigation', { name: 'Secciones de EUR/USD' }));
    expect(nav.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      '/instrumento/EUR_USD',
      '/instrumento/EUR_USD/grafico',
      '/instrumento/EUR_USD/tecnico',
      '/instrumento/EUR_USD/historicos',
    ]);
  });
});

describe('generateMetadata', () => {
  it('el título es "AAPL · Apple Inc." y hay una descripción', async () => {
    const metadata = await generateMetadata({ params: params('AAPL') });

    expect(metadata.title).toBe('AAPL · Apple Inc.');
    expect(metadata.description).toBe(
      'Apple Inc. (AAPL) en NASDAQ: cotización en vivo, gráfico y datos históricos.',
    );
  });

  it('con un slug inválido o inexistente da 404 como el layout', async () => {
    await expect(generateMetadata({ params: params('../x') })).rejects.toThrow(NotFoundError);
    getInstrumentMock.mockRejectedValue(new ApiError(404));
    await expect(generateMetadata({ params: params('ZZZZ') })).rejects.toThrow(NotFoundError);
  });
});
