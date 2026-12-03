import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/components/markets/fixtures';
import { ApiError } from '@/lib/api';
import {
  FAVORITES_CHANGED_MESSAGE,
  FavoritesStore,
  REFETCH_MIN_INTERVAL_MS,
  describeFailure,
} from './store';
import {
  FakeChannel,
  FakeFavoritesApi,
  flush,
  makeFavorite,
  makeFavoritesResponse,
} from './test-utils';

let api: FakeFavoritesApi;
let peers: FakeChannel[];
let clock: number;

/** Almacén ya cargado con esos favoritos (como si la página los hubiera traído del servidor). */
function readyStore(symbols: string[], options: { channel?: boolean } = {}): FavoritesStore {
  api = new FakeFavoritesApi(symbols);
  const store = new FavoritesStore({
    api,
    createChannel: options.channel === false ? () => null : () => new FakeChannel(peers),
    now: () => clock,
  });
  store.seed(makeFavoritesResponse(symbols));
  return store;
}

const symbolsOf = (store: FavoritesStore) => [...store.getSnapshot().symbols];

beforeEach(() => {
  peers = [];
  clock = 1_000_000;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('carga inicial', () => {
  it('empieza en "loading", sin favoritos y con el máximo por defecto', () => {
    const store = new FavoritesStore({ api: new FakeFavoritesApi() });

    expect(store.getSnapshot()).toMatchObject({
      status: 'loading',
      items: [],
      symbols: [],
      count: 0,
      max: 30,
      quoteIntervalSeconds: null,
      error: null,
    });
  });

  it('seed hidrata la lista, el máximo y el intervalo de precios', () => {
    const store = new FavoritesStore({ api: new FakeFavoritesApi() });

    store.seed(makeFavoritesResponse(['AAPL', 'MSFT'], { max: 25, quoteIntervalSeconds: 180 }));

    expect(store.getSnapshot()).toMatchObject({
      status: 'ready',
      symbols: ['AAPL', 'MSFT'],
      count: 2,
      max: 25,
      quoteIntervalSeconds: 180,
    });
    expect(store.getSnapshot().items.map((item) => item.instrument.symbol)).toEqual([
      'AAPL',
      'MSFT',
    ]);
    expect(store.isFavorite('AAPL')).toBe(true);
    expect(store.isFavorite('aapl')).toBe(true);
    expect(store.isFavorite('GOOG')).toBe(false);
  });

  it('seed no avisa a los suscriptores en el acto (se puede llamar al renderizar) sino en una microtarea', async () => {
    const store = new FavoritesStore({ api: new FakeFavoritesApi() });
    const listener = vi.fn();
    store.subscribe(listener);

    store.seed(makeFavoritesResponse(['AAPL']));
    expect(listener).not.toHaveBeenCalled();
    expect(store.getSnapshot().symbols).toEqual(['AAPL']);

    await flush();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('seed ignora la misma respuesta si se repite', () => {
    const store = new FavoritesStore({ api: new FakeFavoritesApi() });
    const response = makeFavoritesResponse(['AAPL']);
    store.seed(response);
    const snapshot = store.getSnapshot();

    store.seed(response);

    expect(store.getSnapshot()).toBe(snapshot);
  });

  it('seed actualiza con datos más nuevos cuando no hay cambios pendientes', () => {
    const store = readyStore(['AAPL']);

    store.seed(makeFavoritesResponse(['AAPL', 'MSFT']));

    expect(symbolsOf(store)).toEqual(['AAPL', 'MSFT']);
  });

  it('seed no pisa lo que el usuario acaba de hacer y aún no se confirmó', async () => {
    const store = readyStore(['AAPL']);
    api.hold = true;
    store.toggle('MSFT');
    await flush();

    store.seed(makeFavoritesResponse(['AAPL']));

    expect(symbolsOf(store)).toEqual(['AAPL', 'MSFT']);
    api.hold = false;
    api.releaseNext();
    await store.settled();
  });

  it('start pide la lista si aún no hay datos', async () => {
    api = new FakeFavoritesApi(['AAPL', 'MSFT']);
    const store = new FavoritesStore({ api, createChannel: () => null, now: () => clock });

    store.start();
    expect(store.getSnapshot().status).toBe('loading');
    await store.settled();

    expect(api.sequence).toEqual(['get']);
    expect(store.getSnapshot()).toMatchObject({ status: 'ready', symbols: ['AAPL', 'MSFT'] });
  });

  it('start no pide nada si la página ya trajo la lista', async () => {
    const store = readyStore(['AAPL']);

    store.start();
    await store.settled();

    expect(api.calls).toEqual([]);
  });

  it('si el primer GET falla queda en "error" y reintentar lo recupera', async () => {
    api = new FakeFavoritesApi(['AAPL']);
    api.failNext('get', new ApiError(0, null, { kind: 'network' }));
    const store = new FavoritesStore({ api, createChannel: () => null, now: () => clock });

    store.start();
    await store.settled();
    expect(store.getSnapshot().status).toBe('error');

    const retry = store.refetch({ force: true });
    expect(store.getSnapshot().status).toBe('loading');
    await retry;

    expect(store.getSnapshot()).toMatchObject({ status: 'ready', symbols: ['AAPL'] });
  });

  it('mientras carga la lista por primera vez no se puede marcar', () => {
    api = new FakeFavoritesApi();
    const store = new FavoritesStore({ api, createChannel: () => null });

    store.toggle('AAPL');

    expect(api.calls).toEqual([]);
    expect(store.isFavorite('AAPL')).toBe(false);
  });
});

describe('marcar y quitar (optimista)', () => {
  it('marcar cambia la lista al instante, antes de que responda la API', async () => {
    const store = readyStore(['AAPL']);
    api.hold = true;

    store.toggle('MSFT');

    expect(store.isFavorite('MSFT')).toBe(true);
    expect(store.getSnapshot().count).toBe(2);
    // La petición ya salió, pero sigue sin respuesta: el servidor aún no tiene a MSFT.
    expect(api.callsOf('add')).toEqual(['MSFT']);
    expect(api.waiting).toBe(1);
    expect(api.symbols).toEqual(['AAPL']);

    api.hold = false;
    api.releaseNext();
    await store.settled();
    expect(api.symbols).toEqual(['AAPL', 'MSFT']);
  });

  it('con los datos de la pantalla (hint) el favorito aparece en la lista sin esperar', async () => {
    const store = readyStore(['AAPL']);
    api.hold = true;

    store.toggle('MSFT', makeItem('MSFT', 'stock', { name: 'Microsoft', quote: { price: 410.1 } }));

    const { items } = store.getSnapshot();
    expect(items.map((item) => item.instrument.symbol)).toEqual(['AAPL', 'MSFT']);
    expect(items[1]).toMatchObject({ position: 1, quote: { price: 410.1 } });
    expect(typeof items[1]?.addedAt).toBe('string');

    api.hold = false;
    api.releaseNext();
    await store.settled();
  });

  it('sin hint el símbolo cuenta como favorito pero la lista espera a la respuesta de la API', async () => {
    const store = readyStore(['AAPL']);
    api.hold = true;

    store.toggle('MSFT');

    expect(store.getSnapshot().symbols).toEqual(['AAPL', 'MSFT']);
    expect(store.getSnapshot().items.map((item) => item.instrument.symbol)).toEqual(['AAPL']);

    api.hold = false;
    api.releaseNext();
    await store.settled();
    expect(store.getSnapshot().items.map((item) => item.instrument.symbol)).toEqual([
      'AAPL',
      'MSFT',
    ]);
  });

  it('al confirmarse, el favorito del servidor sustituye al hint pero conserva la cotización de la pantalla si el servidor aún no tiene', async () => {
    const store = readyStore([]);

    store.toggle('MSFT', makeItem('MSFT', 'stock', { quote: { price: 410.1 } }));
    await store.settled();

    // FakeFavoritesApi crea el favorito nuevo sin cotización ni sparkline.
    expect(store.getSnapshot().items[0]).toMatchObject({
      quote: { price: 410.1 },
      sparkline: [90, 95, 92, 100],
    });
  });

  it('quitar cambia la lista al instante y manda DELETE', async () => {
    const store = readyStore(['AAPL', 'MSFT']);
    api.hold = true;

    store.toggle('AAPL');

    expect(symbolsOf(store)).toEqual(['MSFT']);
    expect(store.isFavorite('AAPL')).toBe(false);
    await flush();
    expect(api.callsOf('remove')).toEqual(['AAPL']);

    api.hold = false;
    api.releaseNext();
    await store.settled();
    expect(api.symbols).toEqual(['MSFT']);
  });

  it('con el máximo alcanzado no marca ni llama a la API, y avisa', async () => {
    const symbols = Array.from({ length: 30 }, (_, index) => `S${index}`);
    const store = readyStore(symbols);

    store.toggle('MSFT');
    await store.settled();

    expect(store.isFull()).toBe(true);
    expect(store.isFavorite('MSFT')).toBe(false);
    expect(api.calls).toEqual([]);
    expect(store.getSnapshot().error?.message).toBe(
      'Has alcanzado el máximo de 30 favoritos. Quita alguno para añadir otro.',
    );
  });

  it('con el máximo alcanzado sí se puede quitar', async () => {
    const symbols = Array.from({ length: 30 }, (_, index) => `S${index}`);
    const store = readyStore(symbols);

    store.toggle('S3');
    await store.settled();

    expect(store.isFull()).toBe(false);
    expect(api.callsOf('remove')).toEqual(['S3']);
  });

  it('respeta el máximo que dé el servidor', () => {
    api = new FakeFavoritesApi();
    const store = new FavoritesStore({ api, createChannel: () => null });
    store.seed(makeFavoritesResponse(['A', 'B'], { max: 2 }));

    expect(store.isFull()).toBe(true);
    store.toggle('C');
    expect(api.calls).toEqual([]);
    expect(store.getSnapshot().error?.message).toContain('máximo de 2 favoritos');
  });
});

describe('reversión y mensajes de error', () => {
  it('si marcar falla, se revierte y se muestra el mensaje de la API', async () => {
    const store = readyStore(['AAPL']);
    api.failNext(
      'add',
      new ApiError(409, {
        statusCode: 409,
        message: 'Has alcanzado el máximo de 30 favoritos. Quita alguno para añadir otro.',
      }),
    );

    store.toggle('MSFT');
    expect(store.isFavorite('MSFT')).toBe(true);
    await store.settled();

    expect(store.isFavorite('MSFT')).toBe(false);
    expect(symbolsOf(store)).toEqual(['AAPL']);
    expect(store.getSnapshot().error).toMatchObject({
      message: 'Has alcanzado el máximo de 30 favoritos. Quita alguno para añadir otro.',
    });
  });

  it.each([
    [400, 'EUR/USD no se puede marcar como favorito'],
    [404, 'El instrumento no existe'],
  ])('un %s se revierte con el texto de la API', async (status, message) => {
    const store = readyStore([]);
    api.failNext('add', new ApiError(status, { statusCode: status, message }));

    store.toggle('XXXX');
    await store.settled();

    expect(symbolsOf(store)).toEqual([]);
    expect(store.getSnapshot().error?.message).toBe(message);
  });

  it('si quitar falla, el favorito vuelve a su sitio', async () => {
    const store = readyStore(['AAPL', 'MSFT', 'GOOG']);
    api.failNext('remove', new ApiError(500, { statusCode: 500, message: 'Fallo interno' }));

    store.toggle('MSFT');
    expect(symbolsOf(store)).toEqual(['AAPL', 'GOOG']);
    await store.settled();

    expect(symbolsOf(store)).toEqual(['AAPL', 'MSFT', 'GOOG']);
    expect(store.getSnapshot().error?.message).toBe('Fallo interno');
  });

  it('si no hay red avisa de que no se guardó y revierte', async () => {
    const store = readyStore([]);
    api.failNext('add', new ApiError(0, null, { kind: 'network' }));

    store.toggle('AAPL');
    await store.settled();

    expect(symbolsOf(store)).toEqual([]);
    expect(store.getSnapshot().error?.message).toBe(
      'No se pudo conectar con la API. El cambio no se guardó en tus favoritos.',
    );
  });

  it('cada error tiene un id nuevo, aunque el texto se repita, y se puede cerrar', async () => {
    const store = readyStore([]);
    api.failNext('add', new ApiError(0, null, { kind: 'network' }));
    api.failNext('add', new ApiError(0, null, { kind: 'network' }));

    store.toggle('AAPL');
    await store.settled();
    const first = store.getSnapshot().error;
    store.toggle('AAPL');
    await store.settled();
    const second = store.getSnapshot().error;

    expect(second?.message).toBe(first?.message);
    expect(second?.id).not.toBe(first?.id);

    store.dismissError();
    expect(store.getSnapshot().error).toBeNull();
  });

  it('un fallo no pierde otros cambios pendientes que sí funcionan', async () => {
    const store = readyStore([]);
    api.failNext('add', new ApiError(404, { statusCode: 404, message: 'No existe' }));

    store.toggle('ZZZZ');
    store.toggle('AAPL');
    await store.settled();

    expect(symbolsOf(store)).toEqual(['AAPL']);
    expect(api.symbols).toEqual(['AAPL']);
  });

  it('describeFailure usa el mensaje de la API y, si no hay, uno genérico', () => {
    expect(
      describeFailure(new ApiError(409, { statusCode: 409, message: 'Máximo alcanzado' })),
    ).toBe('Máximo alcanzado');
    expect(describeFailure(new ApiError(500))).toBe(
      'No se pudo actualizar tus favoritos. Inténtalo de nuevo.',
    );
    expect(describeFailure(new ApiError(0, null, { kind: 'timeout' }))).toContain(
      'tardó demasiado',
    );
    expect(describeFailure(new Error('x'))).toBe(
      'No se pudo actualizar tus favoritos. Inténtalo de nuevo.',
    );
  });
});

describe('carreras: gana la última intención', () => {
  it('marcar y quitar enseguida deja el favorito quitado, con las peticiones una tras otra', async () => {
    const store = readyStore([]);
    api.hold = true;

    store.toggle('AAPL'); // marcar
    store.toggle('AAPL'); // quitar antes de que responda
    expect(store.isFavorite('AAPL')).toBe(false);
    await flush();
    expect(api.sequence).toEqual(['add']);

    api.releaseNext(); // termina el add: ahora hay que quitarlo
    await flush();
    expect(api.sequence).toEqual(['add', 'remove']);
    api.releaseNext();
    api.hold = false;
    await store.settled();

    expect(api.symbols).toEqual([]);
    expect(store.isFavorite('AAPL')).toBe(false);
    expect(api.maxInflight).toBe(1);
  });

  it('quitar y volver a marcar mientras la petición está en curso no manda nada de más', async () => {
    const store = readyStore([]);
    api.hold = true;

    store.toggle('AAPL'); // marcar (en curso)
    store.toggle('AAPL'); // quitar
    store.toggle('AAPL'); // marcar otra vez: es lo último que quiere
    await flush();
    api.releaseNext();
    api.hold = false;
    await store.settled();

    expect(api.sequence).toEqual(['add']);
    expect(api.symbols).toEqual(['AAPL']);
    expect(store.isFavorite('AAPL')).toBe(true);
  });

  it('nunca hay dos peticiones a la vez aunque se pulse muchas veces o en distintos símbolos', async () => {
    const store = readyStore(['AAPL']);

    store.toggle('MSFT');
    store.toggle('AAPL');
    store.toggle('GOOG');
    store.move('MSFT', -1);
    await store.settled();

    expect(api.maxInflight).toBe(1);
    expect(api.symbols).toEqual(symbolsOf(store));
  });

  it('si falla lo primero y el usuario ya lo había deshecho, no queda nada pendiente', async () => {
    const store = readyStore([]);
    api.hold = true;
    api.failNext('add', new ApiError(500, { statusCode: 500, message: 'Fallo' }));

    store.toggle('AAPL');
    store.toggle('AAPL'); // quitar
    await flush();
    api.releaseNext(); // el add falla
    api.hold = false;
    await store.settled();

    expect(symbolsOf(store)).toEqual([]);
    expect(api.sequence).toEqual(['add']);
  });
});

describe('reordenar', () => {
  it('mover cambia el orden al instante y manda todos los símbolos en el orden nuevo', async () => {
    const store = readyStore(['AAPL', 'MSFT', 'GOOG']);
    api.hold = true;

    const position = store.move('GOOG', -1);

    expect(position).toBe(2);
    expect(symbolsOf(store)).toEqual(['AAPL', 'GOOG', 'MSFT']);
    expect(store.getSnapshot().items.map((item) => item.position)).toEqual([0, 1, 2]);
    await flush();
    expect(api.callsOf('reorder')).toEqual([['AAPL', 'GOOG', 'MSFT']]);

    api.hold = false;
    api.releaseNext();
    await store.settled();
    expect(api.symbols).toEqual(['AAPL', 'GOOG', 'MSFT']);
  });

  it('bajar mueve una posición hacia abajo', async () => {
    const store = readyStore(['AAPL', 'MSFT', 'GOOG']);

    expect(store.move('AAPL', 1)).toBe(2);
    await store.settled();

    expect(api.symbols).toEqual(['MSFT', 'AAPL', 'GOOG']);
  });

  it('en los extremos (o con un símbolo que no está) no hace nada', async () => {
    const store = readyStore(['AAPL', 'MSFT']);

    expect(store.move('AAPL', -1)).toBeNull();
    expect(store.move('MSFT', 1)).toBeNull();
    expect(store.move('NOPE', 1)).toBeNull();
    await store.settled();

    expect(api.calls).toEqual([]);
  });

  it('varios movimientos seguidos acaban con el orden que pidió el usuario', async () => {
    const store = readyStore(['A', 'B', 'C', 'D']);
    api.hold = true;

    store.move('D', -1);
    store.move('D', -1);
    store.move('D', -1);
    expect(symbolsOf(store)).toEqual(['D', 'A', 'B', 'C']);
    await flush();
    api.releaseNext();
    await flush();
    api.hold = false;
    api.releaseNext();
    await store.settled();

    expect(api.symbols).toEqual(['D', 'A', 'B', 'C']);
    expect(api.maxInflight).toBe(1);
  });

  it('si falla, el orden vuelve al del servidor y se avisa', async () => {
    const store = readyStore(['AAPL', 'MSFT', 'GOOG']);
    api.failNext(
      'reorder',
      new ApiError(400, { statusCode: 400, message: 'No es una permutación' }),
    );

    store.move('GOOG', -1);
    expect(symbolsOf(store)).toEqual(['AAPL', 'GOOG', 'MSFT']);
    await store.settled();

    expect(symbolsOf(store)).toEqual(['AAPL', 'MSFT', 'GOOG']);
    expect(store.getSnapshot().error?.message).toBe('No es una permutación');
  });

  it('marcar y mover mientras se confirma: primero se añade y luego se ordena', async () => {
    const store = readyStore(['AAPL', 'MSFT']);
    api.hold = true;

    store.toggle('GOOG');
    store.move('GOOG', -1);
    store.move('GOOG', -1);
    expect(symbolsOf(store)).toEqual(['GOOG', 'AAPL', 'MSFT']);
    await flush();
    api.releaseNext(); // add
    await flush();
    api.hold = false;
    api.releaseNext(); // reorder
    await store.settled();

    expect(api.sequence).toEqual(['add', 'reorder']);
    expect(api.symbols).toEqual(['GOOG', 'AAPL', 'MSFT']);
  });
});

describe('varias pestañas (BroadcastChannel)', () => {
  it('tras guardar un cambio avisa a las demás pestañas', async () => {
    const store = readyStore(['AAPL']);
    store.start();
    const channel = peers[0] as FakeChannel;

    store.toggle('MSFT');
    await store.settled();

    expect(channel.sent).toEqual([FAVORITES_CHANGED_MESSAGE]);
  });

  it('no avisa si el cambio falló o no hubo cambios', async () => {
    const store = readyStore(['AAPL']);
    store.start();
    const channel = peers[0] as FakeChannel;
    api.failNext('add', new ApiError(0, null, { kind: 'network' }));

    store.toggle('MSFT');
    await store.settled();

    expect(channel.sent).toEqual([]);
  });

  it('al recibir un aviso de otra pestaña vuelve a pedir la lista', async () => {
    const store = readyStore(['AAPL']);
    store.start();
    api.server = [makeFavorite('AAPL'), makeFavorite('NVDA', { position: 1 })];

    (peers[0] as FakeChannel).receive();
    await store.settled();

    expect(api.sequence).toEqual(['get']);
    expect(symbolsOf(store)).toEqual(['AAPL', 'NVDA']);
  });

  it('dos almacenes (dos pestañas) se sincronizan: lo que marca uno lo ve el otro', async () => {
    const first = readyStore(['AAPL']);
    const firstApi = api;
    first.start();
    const second = new FavoritesStore({
      api: firstApi,
      createChannel: () => new FakeChannel(peers),
      now: () => clock,
    });
    second.seed(makeFavoritesResponse(['AAPL']));
    second.start();

    first.toggle('MSFT');
    await first.settled();
    await second.settled();

    expect(symbolsOf(second)).toEqual(['AAPL', 'MSFT']);
  });

  it('stop cierra el canal y deja de escuchar', async () => {
    const store = readyStore(['AAPL']);
    store.start();
    const channel = peers[0] as FakeChannel;

    store.stop();
    channel.receive();
    await store.settled();

    expect(channel.closed).toBe(true);
    expect(api.calls).toEqual([]);
  });

  it('si el navegador no tiene BroadcastChannel (o no se puede crear) funciona igual', async () => {
    const store = readyStore(['AAPL'], { channel: false });

    expect(() => store.start()).not.toThrow();
    store.toggle('MSFT');
    await store.settled();

    expect(api.symbols).toEqual(['AAPL', 'MSFT']);
  });

  it('el canal real se crea con try/catch: si el constructor lanza, no se rompe', async () => {
    vi.stubGlobal(
      'BroadcastChannel',
      class {
        constructor() {
          throw new Error('no disponible');
        }
      },
    );
    try {
      api = new FakeFavoritesApi(['AAPL']);
      const store = new FavoritesStore({ api }); // createChannel por defecto
      store.seed(makeFavoritesResponse(['AAPL']));

      expect(() => store.start()).not.toThrow();
      store.toggle('MSFT');
      await store.settled();
      expect(api.symbols).toEqual(['AAPL', 'MSFT']);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('volver a pedir la lista (refetch)', () => {
  it('actualiza la lista con la del servidor', async () => {
    const store = readyStore(['AAPL']);
    api.server = [makeFavorite('MSFT'), makeFavorite('AAPL', { position: 1 })];

    await store.refetch({ force: true });

    expect(symbolsOf(store)).toEqual(['MSFT', 'AAPL']);
  });

  it('sin force no repite la consulta antes del tiempo mínimo (recuperar el foco muchas veces)', async () => {
    const store = readyStore(['AAPL']);

    await store.refetch(); // la hidratación acaba de hacer la consulta: demasiado pronto
    expect(api.calls).toEqual([]);

    clock += REFETCH_MIN_INTERVAL_MS + 1;
    await store.refetch();
    expect(api.sequence).toEqual(['get']);

    await store.refetch();
    expect(api.sequence).toEqual(['get']);
  });

  it('con force consulta siempre', async () => {
    const store = readyStore(['AAPL']);

    await store.refetch({ force: true });
    await store.refetch({ force: true });

    expect(api.sequence).toEqual(['get', 'get']);
  });

  it('no pisa un cambio sin confirmar: espera a que termine y entonces vuelve a pedir', async () => {
    const store = readyStore(['AAPL']);
    api.hold = true;

    store.toggle('MSFT');
    await flush();
    void store.refetch({ force: true });
    expect(api.callsOf('get')).toEqual([]);

    api.hold = false;
    api.releaseNext();
    await store.settled();

    expect(api.sequence).toEqual(['add', 'get']);
    expect(symbolsOf(store)).toEqual(['AAPL', 'MSFT']);
  });

  it('si el usuario cambia algo mientras llega la respuesta, esa respuesta no pisa su cambio', async () => {
    const store = readyStore(['AAPL']);
    api.hold = true;

    const fetching = store.refetch({ force: true });
    await flush();
    store.toggle('MSFT'); // el GET (viejo) sigue en curso
    await flush();
    expect(symbolsOf(store)).toEqual(['AAPL', 'MSFT']);

    api.releaseNext(); // llega el GET viejo, sin MSFT
    await flush();
    api.hold = false;
    api.releaseNext();
    await fetching;
    await store.settled();

    expect(symbolsOf(store)).toEqual(['AAPL', 'MSFT']);
    expect(api.symbols).toEqual(['AAPL', 'MSFT']);
  });

  it('un fallo con datos ya cargados se ignora (se conserva la lista)', async () => {
    const store = readyStore(['AAPL']);
    api.failNext('get', new ApiError(0, null, { kind: 'network' }));

    await store.refetch({ force: true });

    expect(store.getSnapshot()).toMatchObject({ status: 'ready', symbols: ['AAPL'], error: null });
  });

  it('no lanza dos consultas a la vez', async () => {
    const store = readyStore(['AAPL']);
    api.hold = true;

    const first = store.refetch({ force: true });
    const second = store.refetch({ force: true });
    await flush();
    api.hold = false;
    api.releaseNext();
    await Promise.all([first, second]);

    expect(api.callsOf('get')).toHaveLength(1);
  });
});

describe('suscripción', () => {
  it('avisa a los suscriptores en cada cambio y deja de avisar al darse de baja', async () => {
    const store = readyStore(['AAPL']);
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);

    store.toggle('MSFT');
    expect(listener).toHaveBeenCalled();

    await store.settled();
    unsubscribe();
    listener.mockClear();
    store.toggle('GOOG');
    expect(listener).not.toHaveBeenCalled();
    await store.settled();
  });

  it('la foto solo cambia de objeto cuando cambia el estado', () => {
    const store = readyStore(['AAPL']);
    const snapshot = store.getSnapshot();

    expect(store.getSnapshot()).toBe(snapshot);
    store.dismissError(); // no hay error: no cambia nada
    expect(store.getSnapshot()).toBe(snapshot);
  });
});
