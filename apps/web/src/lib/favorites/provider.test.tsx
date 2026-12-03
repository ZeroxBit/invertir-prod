// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FavoritesProvider, FavoritesSeed, useFavoriteState, useFavorites } from './provider';
import { FavoritesStore, REFETCH_MIN_INTERVAL_MS } from './store';
import { FakeChannel, FakeFavoritesApi, flush, makeFavoritesResponse } from './test-utils';

let api: FakeFavoritesApi;
let channels: FakeChannel[];
let clock: number;

function makeStore(symbols: string[] = ['AAPL'], seeded = true): FavoritesStore {
  api = new FakeFavoritesApi(symbols);
  const store = new FavoritesStore({
    api,
    createChannel: () => new FakeChannel(channels),
    now: () => clock,
  });
  if (seeded) store.seed(makeFavoritesResponse(symbols));
  return store;
}

/** Muestra el estado de un símbolo y cuenta cuántas veces se renderiza. */
function Probe({ symbol, onRender }: { symbol: string; onRender?: () => void }) {
  onRender?.();
  const state = useFavoriteState(symbol);
  return (
    <p data-testid={`probe-${symbol}`}>
      {`${state.available}:${state.favorite}:${state.full}:${state.loading}`}
    </p>
  );
}

function Summary() {
  const favorites = useFavorites();
  return (
    <p data-testid="summary">
      {`${favorites.available ? 'sí' : 'no'}|${favorites.status}|${favorites.symbols.join(',')}|${favorites.count}/${favorites.max}`}
    </p>
  );
}

const text = (id: string) => screen.getByTestId(id).textContent;

beforeEach(() => {
  channels = [];
  clock = 1_000_000;
});

afterEach(cleanup);

describe('FavoritesProvider', () => {
  it('sin proveedor los favoritos no están disponibles', () => {
    render(
      <>
        <Probe symbol="AAPL" />
        <Summary />
      </>,
    );

    expect(text('probe-AAPL')).toBe('false:false:false:false');
    expect(text('summary')).toBe('no|ready||0/30');
  });

  it('con proveedor y la página ya hidratada no pide la lista', async () => {
    const store = makeStore(['AAPL', 'MSFT']);

    render(
      <FavoritesProvider store={store}>
        <Summary />
      </FavoritesProvider>,
    );
    await act(flush);

    expect(text('summary')).toBe('sí|ready|AAPL,MSFT|2/30');
    expect(api.calls).toEqual([]);
  });

  it('sin datos del servidor pide la lista en el cliente al montarse', async () => {
    const store = makeStore(['AAPL', 'MSFT'], false);

    render(
      <FavoritesProvider store={store}>
        <Summary />
        <Probe symbol="AAPL" />
      </FavoritesProvider>,
    );
    expect(text('summary')).toBe('sí|loading||0/30');
    expect(text('probe-AAPL')).toBe('true:false:false:true');

    await act(() => store.settled());

    expect(api.sequence).toEqual(['get']);
    expect(text('summary')).toBe('sí|ready|AAPL,MSFT|2/30');
    expect(text('probe-AAPL')).toBe('true:true:false:false');
  });

  it('crea su propio almacén si no se le da uno', async () => {
    render(
      <FavoritesProvider>
        <Summary />
      </FavoritesProvider>,
    );

    expect(text('summary')).toBe('sí|loading||0/30');
    await act(flush);
  });

  it('al recuperar el foco la ventana vuelve a pedir la lista', async () => {
    const store = makeStore(['AAPL']);
    render(
      <FavoritesProvider store={store}>
        <Summary />
      </FavoritesProvider>,
    );
    api.server = makeFavoritesResponse(['AAPL', 'NVDA']).items;
    clock += REFETCH_MIN_INTERVAL_MS + 1;

    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      await store.settled();
    });

    expect(api.sequence).toEqual(['get']);
    expect(text('summary')).toBe('sí|ready|AAPL,NVDA|2/30');
  });

  it('también al volver a mostrarse la pestaña (visibilitychange)', async () => {
    const store = makeStore(['AAPL']);
    render(
      <FavoritesProvider store={store}>
        <Summary />
      </FavoritesProvider>,
    );
    clock += REFETCH_MIN_INTERVAL_MS + 1;

    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await store.settled();
    });

    expect(api.sequence).toEqual(['get']);
  });

  it('no consulta si la pestaña está oculta', async () => {
    const store = makeStore(['AAPL']);
    render(
      <FavoritesProvider store={store}>
        <Summary />
      </FavoritesProvider>,
    );
    clock += REFETCH_MIN_INTERVAL_MS + 1;
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    try {
      await act(async () => {
        window.dispatchEvent(new Event('focus'));
        await store.settled();
      });
    } finally {
      Reflect.deleteProperty(document, 'visibilityState');
    }

    expect(api.calls).toEqual([]);
  });

  it('recuperar el foco varias veces seguidas consulta una sola vez', async () => {
    const store = makeStore(['AAPL']);
    render(
      <FavoritesProvider store={store}>
        <Summary />
      </FavoritesProvider>,
    );
    clock += REFETCH_MIN_INTERVAL_MS + 1;

    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      await store.settled();
      window.dispatchEvent(new Event('focus'));
      await store.settled();
    });

    expect(api.callsOf('get')).toHaveLength(1);
  });

  it('al desmontarse deja de escuchar el foco y cierra el canal entre pestañas', async () => {
    const store = makeStore(['AAPL']);
    const { unmount } = render(
      <FavoritesProvider store={store}>
        <Summary />
      </FavoritesProvider>,
    );
    expect(channels).toHaveLength(1);

    unmount();
    clock += REFETCH_MIN_INTERVAL_MS + 1;
    window.dispatchEvent(new Event('focus'));
    await store.settled();

    expect(channels[0]?.closed).toBe(true);
    expect(api.calls).toEqual([]);
  });

  it('con React Strict Mode (doble montaje) abre un solo canal activo y escucha al otro lado', async () => {
    const store = makeStore(['AAPL']);
    const { StrictMode } = await import('react');
    render(
      <StrictMode>
        <FavoritesProvider store={store}>
          <Summary />
        </FavoritesProvider>
      </StrictMode>,
    );

    const active = channels.filter((channel) => !channel.closed);
    expect(active).toHaveLength(1);
    api.server = makeFavoritesResponse(['AAPL', 'MSFT']).items;
    await act(async () => {
      active[0]?.receive();
      await store.settled();
    });

    expect(text('summary')).toBe('sí|ready|AAPL,MSFT|2/30');
  });
});

describe('FavoritesSeed', () => {
  it('las estrellas salen ya marcadas en el HTML del servidor (sin parpadeo)', () => {
    const store = makeStore([], false);

    const html = renderToString(
      <FavoritesProvider store={store}>
        <FavoritesSeed response={makeFavoritesResponse(['AAPL'])} />
        <Probe symbol="AAPL" />
        <Probe symbol="MSFT" />
      </FavoritesProvider>,
    );

    expect(html).toContain('true:true:false:false');
    expect(html).toContain('true:false:false:false');
    expect(html).not.toContain('loading');
  });

  it('en el cliente, la primera renderización ya tiene el estado del servidor', () => {
    const store = makeStore([], false);
    const seen: string[] = [];

    function Recorder() {
      const state = useFavoriteState('AAPL');
      seen.push(`${state.favorite}:${state.loading}`);
      return null;
    }
    render(
      <FavoritesProvider store={store}>
        <FavoritesSeed response={makeFavoritesResponse(['AAPL'])} />
        <Recorder />
      </FavoritesProvider>,
    );

    expect(seen[0]).toBe('true:false');
    expect(seen).not.toContain('false:true');
  });

  it('con null no hace nada y el cliente pide la lista por su cuenta', async () => {
    const store = makeStore(['AAPL'], false);

    render(
      <FavoritesProvider store={store}>
        <FavoritesSeed response={null} />
        <Summary />
      </FavoritesProvider>,
    );
    expect(text('summary')).toBe('sí|loading||0/30');
    await act(() => store.settled());

    expect(text('summary')).toBe('sí|ready|AAPL|1/30');
  });

  it('una respuesta nueva (tras router.refresh) actualiza la lista y avisa a quien la lee', async () => {
    const store = makeStore(['AAPL']);
    const { rerender } = render(
      <FavoritesProvider store={store}>
        <FavoritesSeed response={makeFavoritesResponse(['AAPL'])} />
        <Summary />
      </FavoritesProvider>,
    );

    await act(async () => {
      rerender(
        <FavoritesProvider store={store}>
          <FavoritesSeed response={makeFavoritesResponse(['AAPL', 'MSFT'])} />
          <Summary />
        </FavoritesProvider>,
      );
      await flush();
    });

    expect(text('summary')).toBe('sí|ready|AAPL,MSFT|2/30');
  });
});

describe('useFavoriteState', () => {
  it('solo vuelve a renderizar la estrella cuyo estado cambió', async () => {
    const store = makeStore(['AAPL']);
    let aaplRenders = 0;
    let msftRenders = 0;
    render(
      <FavoritesProvider store={store}>
        <Probe symbol="AAPL" onRender={() => (aaplRenders += 1)} />
        <Probe symbol="MSFT" onRender={() => (msftRenders += 1)} />
      </FavoritesProvider>,
    );
    const [aapl, msft] = [aaplRenders, msftRenders];

    await act(async () => {
      store.toggle('MSFT');
      await store.settled();
    });

    expect(text('probe-MSFT')).toBe('true:true:false:false');
    expect(msftRenders).toBeGreaterThan(msft);
    expect(aaplRenders).toBe(aapl);
  });

  it('con el máximo alcanzado, "full" es verdadero para todas las estrellas', async () => {
    const symbols = Array.from({ length: 30 }, (_, index) => `S${index}`);
    const store = makeStore(symbols);
    render(
      <FavoritesProvider store={store}>
        <Probe symbol="S1" />
        <Probe symbol="OTRO" />
      </FavoritesProvider>,
    );

    expect(text('probe-S1')).toBe('true:true:true:false');
    expect(text('probe-OTRO')).toBe('true:false:true:false');
  });
});
