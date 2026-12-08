import { UnrecoverableError } from 'bullmq';
import { describe, expect, it } from 'vitest';

import {
  createWorld,
  IN_SESSION,
  marketError,
  seedDailyHistory,
  type World,
} from '../../../test/helpers/world';
import { gapLimit } from '../daily-gap';
import { BackfillHandler } from './backfill.handler';

const TRACKED = ['AAPL', 'BTC/USD', 'CSPX.L'];

/**
 * Generar 5000 velas por símbolo e intervalo cuesta al mock de ~1 s (1 minuto) a varios
 * segundos (diarias de cripto y divisas), y con la máquina cargada pasaba del timeout de 5 s.
 * Estos tests comprueban QUÉ pide el handler (símbolos, intervalos y `limit`) y que lo que recibe
 * se guarda, no cuánto cuesta generar el histórico: el proveedor apunta el `limit` real (5000)
 * pero genera solo MAX_CANDLES velas. El volumen completo (5000 velas de 1m, miles diarias) se
 * comprueba en `test/integration/handlers.integration.test.ts`, con BD real.
 */
const MAX_CANDLES = 50;

async function setup(tracked: string[] = TRACKED) {
  const world = await createWorld(tracked, IN_SESSION, { maxCandles: MAX_CANDLES });
  const handler = new BackfillHandler({
    ...world.context,
    provider: world.provider,
    candles: world.candles,
    getDailyOnlySymbols: world.getDailyOnlySymbols,
    getHistoryOnlySymbols: world.getHistoryOnlySymbols,
    retryGuard: world.retryGuard,
    portfolio: world.portfolio,
  });
  return { world, handler };
}

describe('BackfillHandler', () => {
  it('carga velas 1d (limit 5000) de todos los seguidos y 1m (limit 5000) solo de los de intradía', async () => {
    const { world, handler } = await setup();

    const summary = await handler.run();

    const requests = world.provider.calls.getCandles.map(
      (call) => `${call.symbol}:${call.interval}:${call.opts?.limit}`,
    );
    expect(requests).toEqual([
      'AAPL:1d:5000',
      'AAPL:1m:5000',
      'BTC/USD:1d:5000',
      'BTC/USD:1m:5000',
      'CSPX.L:1d:5000',
    ]);
    expect(summary.symbols).toBe(3);
    expect(summary.failures).toBe(0);
    // Todo lo que devolvió el proveedor quedó guardado, y de los ETF irlandeses nada de 1m.
    for (const symbol of ['AAPL', 'BTC/USD']) {
      expect(world.candles.count('1d', symbol)).toBe(MAX_CANDLES);
      expect(world.candles.count('1m', symbol)).toBe(MAX_CANDLES);
    }
    expect(world.candles.count('1d', 'CSPX.L')).toBe(MAX_CANDLES);
    expect(world.candles.count('1m', 'CSPX.L')).toBe(0);
  });

  it('los ETF irlandeses nunca piden velas de 1 minuto', async () => {
    const { world, handler } = await setup(['CSPX.L', 'SXR8.DE']);

    await handler.run();

    expect(world.provider.calls.getCandles.every((call) => call.interval === '1d')).toBe(true);
    expect(world.provider.calls.getCandles).toHaveLength(2);
  });

  it('solo toca lo que falta: no repite los símbolos que ya tienen velas', async () => {
    const { world, handler } = await setup(['AAPL']);
    await handler.run();
    world.provider.calls.getCandles.length = 0;

    const second = await handler.run();

    expect(second).toMatchObject({ symbols: 0, rows: 0 });
    expect(world.provider.calls.getCandles).toEqual([]);
  });

  it('pide 1m a un símbolo que ya tenía 1d pero no 1m', async () => {
    const { world, handler } = await setup(['AAPL']);
    await world.candles.upsert('1d', world.instruments.idOf('AAPL'), [
      { time: 1795996800, open: 1, high: 2, low: 1, close: 2, volume: 1 },
    ]);

    await handler.run();

    expect(world.provider.calls.getCandles.map((c) => c.interval)).toEqual(['1m']);
  });

  it('el fallo de un símbolo no tumba a los demás; si es reintentable el job se reintenta', async () => {
    const { world, handler } = await setup(['AAPL', 'EUR/USD']);
    world.provider.candleErrors.set('EUR/USD', marketError('network'));

    await expect(handler.run()).rejects.toThrow(/network/);

    // Aun así, lo que sí se pudo cargar quedó guardado.
    expect(world.candles.count('1d', 'AAPL')).toBeGreaterThan(0);
    expect(world.candles.count('1d', 'EUR/USD')).toBe(0);
    expect(world.logger.text('warn')).toContain('velas 1d de EUR/USD');
  });

  it('un reintento solo rehace los símbolos que fallaron', async () => {
    const { world, handler } = await setup(['AAPL', 'EUR/USD']);
    world.provider.candleErrors.set('EUR/USD', marketError('rate_limit'));
    await expect(handler.run()).rejects.toThrow();
    world.provider.candleErrors.clear();
    world.provider.calls.getCandles.length = 0;

    await handler.run();

    expect(new Set(world.provider.calls.getCandles.map((c) => c.symbol))).toEqual(
      new Set(['EUR/USD']),
    );
  });

  it('un símbolo que no existe en el proveedor (not_found) no tumba el job', async () => {
    const { world, handler } = await setup(['AAPL', 'MSFT']);
    world.provider.candleErrors.set('MSFT', marketError('not_found'));

    const summary = await handler.run();

    expect(summary.failures).toBe(2); // 1d y 1m de MSFT
    expect(world.candles.count('1d', 'AAPL')).toBeGreaterThan(0);
  });

  it('budget_exhausted para el job en el acto y sin reintentos', async () => {
    const { world, handler } = await setup(['AAPL', 'MSFT']);
    world.provider.candleErrors.set('AAPL', marketError('budget_exhausted'));

    await expect(handler.run()).rejects.toBeInstanceOf(UnrecoverableError);
    expect(world.provider.calls.getCandles.map((c) => c.symbol)).toEqual(['AAPL']);
  });

  it('si todo falla con plan o bad_request, el job falla sin reintentos', async () => {
    const { world, handler } = await setup(['AAPL']);
    world.provider.candleErrors.set('AAPL', marketError('plan'));

    await expect(handler.run()).rejects.toBeInstanceOf(UnrecoverableError);
  });

  it('para entre símbolos si se está apagando el worker', async () => {
    const { world, handler } = await setup(['AAPL', 'MSFT']);
    world.stop();

    const summary = await handler.run();

    expect(world.provider.calls.getCandles).toEqual([]);
    expect(summary.rows).toBe(0);
    expect(world.logger.text('warn')).toContain('apagado');
  });
  it('un par de divisas solo diario carga únicamente 1d (limit 5000), aunque no sea is_tracked', async () => {
    const { world, handler } = await setup(['AAPL']);
    world.dailyOnly.push('USD/MXN', 'GBP/USD');
    // Solo tiene sentido si no son is_tracked: el almacén los trae por la lista de solo diarios.
    expect(world.instruments.rows.get('USD/MXN')?.isTracked).toBe(false);

    const summary = await handler.run();

    const requests = world.provider.calls.getCandles.map(
      (call) => `${call.symbol}:${call.interval}:${call.opts?.limit}`,
    );
    expect(requests).toContain('USD/MXN:1d:5000');
    expect(requests).toContain('GBP/USD:1d:5000');
    expect(requests.filter((request) => request.includes(':1m:'))).toEqual(['AAPL:1m:5000']);
    expect(summary.symbols).toBe(3);
    expect(world.candles.count('1d', 'USD/MXN')).toBe(MAX_CANDLES);
    expect(world.candles.count('1m', 'USD/MXN')).toBe(0);
    expect(world.instruments.rows.get('USD/MXN')?.isTracked).toBe(false);
  });

  it('un par solo diario que ya tiene velas 1d no se vuelve a pedir ni pide 1m', async () => {
    const { world, handler } = await setup(['AAPL']);
    world.dailyOnly.push('USD/MXN');
    await handler.run();
    world.provider.calls.getCandles.length = 0;

    const second = await handler.run();

    expect(second).toMatchObject({ symbols: 0, rows: 0 });
    expect(world.provider.calls.getCandles).toEqual([]);
  });

  it('un par que ya se sigue del todo carga 1d y 1m como cualquier seguido', async () => {
    const { world, handler } = await setup(['EUR/USD']);
    world.dailyOnly.push('EUR/USD');

    await handler.run();

    expect(world.provider.calls.getCandles.map((call) => call.interval)).toEqual(['1d', '1m']);
  });

  it('un par solo diario que no está en el catálogo activo se ignora', async () => {
    const { world, handler } = await setup(['AAPL']);
    world.dailyOnly.push('XXX/YYY');

    await handler.run();

    expect(world.provider.calls.getCandles.map((call) => call.symbol)).not.toContain('XXX/YYY');
  });

  describe('histórico de operaciones pasadas (solo 1d, una vez)', () => {
    /** MSFT: está en el catálogo, no se sigue y tiene una operación (la posición está cerrada). */
    async function setupClosed() {
      const { world, handler } = await setup(['AAPL']);
      world.historyOnly.push('MSFT');
      expect(world.instruments.rows.get('MSFT')?.isTracked).toBe(false);
      const calls = () => world.provider.calls.getCandles.filter((call) => call.symbol === 'MSFT');
      return { world, handler, calls };
    }

    it('carga únicamente 1d (limit 5000), sin 1m y sin marcarlo como seguido', async () => {
      const { world, handler, calls } = await setupClosed();

      const summary = await handler.run();

      expect(calls().map((call) => `${call.interval}:${call.opts?.limit}`)).toEqual(['1d:5000']);
      expect(world.candles.count('1d', 'MSFT')).toBe(MAX_CANDLES);
      expect(world.candles.count('1m', 'MSFT')).toBe(0);
      expect(world.instruments.rows.get('MSFT')?.isTracked).toBe(false);
      expect(summary).toMatchObject({ symbols: 2, failures: 0 });
      expect(world.retryGuard.recorded).toEqual([]);
    });

    it('se carga una sola vez: con velas 1d ya no se vuelve a pedir', async () => {
      const { world, handler, calls } = await setupClosed();
      await handler.run();
      world.provider.calls.getCandles.length = 0;

      const second = await handler.run();

      expect(second).toMatchObject({ symbols: 0, rows: 0 });
      expect(calls()).toEqual([]);
    });

    it('un instrumento con operaciones que ya tiene velas 1d no gasta ningún crédito', async () => {
      const { world, handler, calls } = await setupClosed();
      await world.candles.upsert('1d', world.instruments.idOf('MSFT'), [
        { time: 1795996800, open: 1, high: 2, low: 1, close: 2, volume: 1 },
      ]);

      await handler.run();

      expect(calls()).toEqual([]);
      expect(world.candles.count('1d', 'MSFT')).toBe(1);
    });

    it('si el proveedor falla sin parar, deja de intentarlo tras 3 fallos seguidos', async () => {
      const { world, handler, calls } = await setupClosed();
      world.provider.candleErrors.set('MSFT', marketError('network'));

      // Los tres intentos del propio job: cada uno falla y se reintenta.
      for (let attempt = 0; attempt < 3; attempt++) {
        await expect(handler.run()).rejects.toThrow(/network/);
      }
      expect(calls()).toHaveLength(3);
      expect(world.retryGuard.recorded).toEqual([
        { symbol: 'MSFT', permanent: false },
        { symbol: 'MSFT', permanent: false },
        { symbol: 'MSFT', permanent: false },
      ]);

      // Un cuarto backfill (otro símbolo nuevo, el arranque...) ya no le gasta nada y no reintenta.
      world.logger.messages.length = 0;
      const fourth = await handler.run();

      expect(calls()).toHaveLength(3);
      expect(fourth.detail).toBe('1 en espera tras fallos recientes');
      expect(fourth.failures).toBe(0);
      expect(world.logger.text('warn')).toContain('no se carga el histórico diario de MSFT');
    });

    it('pasadas 24 h desde el último fallo vuelve a intentarlo', async () => {
      const { world, handler, calls } = await setupClosed();
      world.provider.candleErrors.set('MSFT', marketError('network'));
      for (let attempt = 0; attempt < 3; attempt++) {
        await expect(handler.run()).rejects.toThrow();
      }
      world.retryGuard.expire();
      world.provider.candleErrors.clear();

      await handler.run();

      expect(calls()).toHaveLength(4);
      expect(world.candles.count('1d', 'MSFT')).toBe(MAX_CANDLES);
    });

    it('un fallo pasajero que luego se recupera carga el histórico y no se repite', async () => {
      const { world, handler, calls } = await setupClosed();
      world.provider.candleErrors.set('MSFT', marketError('network'));
      await expect(handler.run()).rejects.toThrow();
      world.provider.candleErrors.clear();

      await handler.run();
      await handler.run();

      expect(calls()).toHaveLength(2); // el fallo y el éxito; la tercera vez ya tiene velas
      expect(world.candles.count('1d', 'MSFT')).toBe(MAX_CANDLES);
    });

    it('un fallo definitivo (not_found) agota los intentos de golpe y no reintenta nunca', async () => {
      const { world, handler, calls } = await setupClosed();
      world.provider.candleErrors.set('MSFT', marketError('not_found'));

      const first = await handler.run();
      const second = await handler.run();

      expect(first.failures).toBe(1);
      expect(second.failures).toBe(0);
      expect(calls()).toHaveLength(1);
      expect(world.retryGuard.recorded).toEqual([{ symbol: 'MSFT', permanent: true }]);
    });

    it('si el proveedor no tiene velas del símbolo (lista vacía) no se vuelve a pedir', async () => {
      const { world, handler, calls } = await setupClosed();
      world.provider.emptyCandles.add('MSFT');

      const first = await handler.run();
      const second = await handler.run();

      expect(first.failures).toBe(0); // no es un error: no hay nada que reintentar
      expect(calls()).toHaveLength(1);
      expect(second.detail).toBe('1 en espera tras fallos recientes');
      expect(world.retryGuard.recorded).toEqual([{ symbol: 'MSFT', permanent: true }]);
      expect(world.logger.text('warn')).toContain('no tiene velas diarias de MSFT');
    });

    it('budget_exhausted para el job y no cuenta como fallo del símbolo', async () => {
      const { world, handler } = await setupClosed();
      world.provider.candleErrors.set('MSFT', marketError('budget_exhausted'));

      await expect(handler.run()).rejects.toBeInstanceOf(UnrecoverableError);

      expect(world.retryGuard.recorded).toEqual([]);
    });

    it('el bloqueo de un símbolo no impide cargar los demás', async () => {
      const { world, handler } = await setup(['AAPL']);
      world.historyOnly.push('MSFT', 'NVDA');
      world.provider.candleErrors.set('MSFT', marketError('not_found'));
      await handler.run();
      world.provider.calls.getCandles.length = 0;

      expect(world.candles.count('1d', 'NVDA')).toBe(MAX_CANDLES);
      expect(world.candles.count('1d', 'MSFT')).toBe(0);
      await handler.run();
      expect(world.provider.calls.getCandles).toEqual([]);
    });

    it('un fallo de un símbolo seguido no pasa por el freno de reintentos', async () => {
      const { world, handler } = await setup(['AAPL', 'EUR/USD']);
      world.provider.candleErrors.set('EUR/USD', marketError('network'));

      await expect(handler.run()).rejects.toThrow(/network/);

      expect(world.retryGuard.recorded).toEqual([]);
    });

    it('un instrumento que no está en el catálogo activo se ignora', async () => {
      const { world, handler } = await setup(['AAPL']);
      world.historyOnly.push('XXX');

      await handler.run();

      expect(world.provider.calls.getCandles.map((call) => call.symbol)).not.toContain('XXX');
    });
  });
});

/** Velas diarias atrasadas: un símbolo que se dejó de seguir y vuelve, o una parada larga del worker. */
describe('BackfillHandler: histórico diario atrasado', () => {
  const lastDaily = (world: World, symbol: string) =>
    new Date((world.candles.lastTime('1d', symbol) ?? 0) * 1000);
  const dailyCalls = (world: World, symbol: string) =>
    world.provider.calls.getCandles.filter(
      (call) => call.symbol === symbol && call.interval === '1d',
    );
  /** Una vela de 1 minuto cualquiera: así el símbolo no pide el intradía y solo se ve lo diario. */
  async function haveMinutes(world: World, symbol: string): Promise<void> {
    const time = Math.floor(IN_SESSION.getTime() / 1000) - 3600;
    await world.candles.upsert('1m', world.instruments.idOf(symbol), [
      { time, open: 1, high: 1, low: 1, close: 1, volume: 1 },
    ]);
  }

  it('si la última vela diaria va más de 7 días atrasada pide las que faltan, con una petición, y deja el histórico sin huecos hasta hoy', async () => {
    const { world, handler } = await setup(['AAPL']);
    await seedDailyHistory(world, 'AAPL', { daysAgo: 40, count: 30 });
    await haveMinutes(world, 'AAPL');
    const last = lastDaily(world, 'AAPL');

    const summary = await handler.run();

    expect(dailyCalls(world, 'AAPL').map((call) => call.opts?.limit)).toEqual([
      gapLimit(last, IN_SESSION),
    ]);
    expect(summary).toMatchObject({ symbols: 1, failures: 0 });
    expect(summary.rows).toBeGreaterThan(0);
    expect(world.logger.text('log')).toContain('les falta un tramo');
    // Todas las sesiones desde la última guardada hasta hoy están: sin huecos.
    const latest = await world.provider.getCandles('AAPL', '1d', { limit: 50 });
    const stored = world.candles.candles['1d'].get(world.instruments.idOf('AAPL'));
    for (const candle of latest.filter((c) => c.time >= last.getTime() / 1000)) {
      expect(stored?.has(candle.time)).toBe(true);
    }
    expect(world.candles.lastTime('1d', 'AAPL')).toBe(latest[latest.length - 1]?.time);
  });

  it('un histórico al día, o con el retraso normal de un fin de semana, no gasta ningún crédito', async () => {
    const { world, handler } = await setup(['AAPL', 'BTC/USD']);
    await seedDailyHistory(world, 'AAPL', { daysAgo: 3, count: 30 });
    await seedDailyHistory(world, 'BTC/USD', { daysAgo: 1, count: 30 });
    await haveMinutes(world, 'AAPL');
    await haveMinutes(world, 'BTC/USD');

    const summary = await handler.run();

    expect(world.provider.calls.getCandles).toEqual([]);
    expect(summary).toMatchObject({ symbols: 0, rows: 0 });
  });

  it('la cripto y las divisas también se reparan (cotizan casi a diario, así que 7 días son un hueco claro)', async () => {
    const { world, handler } = await setup(['BTC/USD', 'EUR/USD']);
    for (const symbol of ['BTC/USD', 'EUR/USD']) {
      await seedDailyHistory(world, symbol, { daysAgo: 9, count: 20 });
      await haveMinutes(world, symbol);
    }

    await handler.run();

    for (const symbol of ['BTC/USD', 'EUR/USD']) {
      expect(dailyCalls(world, symbol)).toHaveLength(1);
      expect(world.candles.lastTime('1d', symbol)).toBeGreaterThan(
        IN_SESSION.getTime() / 1000 - 2 * 86_400,
      );
    }
  });

  it('un par solo diario se repara con una sola petición, aunque la ventana no se solape (las divisas no tienen split)', async () => {
    const { world, handler } = await setup(['AAPL']);
    world.dailyOnly.push('USD/MXN');
    await seedDailyHistory(world, 'USD/MXN', { daysAgo: 200, count: 20 });
    await seedDailyHistory(world, 'AAPL', { daysAgo: 1, count: 20 });
    await haveMinutes(world, 'AAPL');
    const last = lastDaily(world, 'USD/MXN');

    await handler.run();

    expect(dailyCalls(world, 'USD/MXN').map((call) => call.opts?.limit)).toEqual([
      gapLimit(last, IN_SESSION),
    ]);
    expect(world.candles.lastTime('1m', 'USD/MXN')).toBeUndefined();
  });

  it('un ETF irlandés atrasado también se repara (sin comprobación de split: no viene ajustado)', async () => {
    const { world, handler } = await setup(['CSPX.L']);
    await seedDailyHistory(world, 'CSPX.L', { daysAgo: 30, count: 20, factor: 4 });

    await handler.run();

    expect(dailyCalls(world, 'CSPX.L')).toHaveLength(1);
    expect(world.logger.text('warn')).not.toContain('split');
  });

  it('si hubo un split durante el hueco, recarga el histórico completo (limit 5000) y deja la escala nueva', async () => {
    const { world, handler } = await setup(['AAPL']);
    const history = await seedDailyHistory(world, 'AAPL', { daysAgo: 40, count: 30, factor: 4 });
    await haveMinutes(world, 'AAPL');
    const last = lastDaily(world, 'AAPL');

    await handler.run();

    expect(dailyCalls(world, 'AAPL').map((call) => call.opts?.limit)).toEqual([
      gapLimit(last, IN_SESSION),
      5000,
    ]);
    expect(world.logger.text('warn')).toContain(
      'AAPL parece haber tenido un split durante el hueco',
    );
    // La última de entonces era provisional (la sesión seguía abierta): se compara la anterior.
    const newest = history[history.length - 2];
    const stored = world.candles.candles['1d'].get(world.instruments.idOf('AAPL'));
    // Esa vela guardada antes del hueco volvió a la escala del proveedor (se dividió entre 4).
    expect(stored?.get(newest?.time ?? 0)?.close).toBeCloseTo(newest?.close ?? 0, 6);
  });

  it('si no hay solape suficiente para comprobar la escala (acciones), pide el histórico completo', async () => {
    const { world, handler } = await setup(['AAPL']);
    await seedDailyHistory(world, 'AAPL', { daysAgo: 200, count: 30 });
    await haveMinutes(world, 'AAPL');
    const last = lastDaily(world, 'AAPL');

    await handler.run();

    // El mock da como mucho 50 velas (unas 10 semanas): la petición corta no llega hasta lo guardado.
    expect(dailyCalls(world, 'AAPL').map((call) => call.opts?.limit)).toEqual([
      gapLimit(last, IN_SESSION),
      5000,
    ]);
    expect(world.logger.text('warn')).toContain('no se solapan lo bastante');
  });

  describe('posiciones cerradas', () => {
    async function setupClosed(daysAgo: number, lastTrade: string | undefined) {
      const { world, handler } = await setup(['AAPL']);
      world.historyOnly.push('MSFT');
      await seedDailyHistory(world, 'MSFT', { daysAgo, count: 20 });
      await seedDailyHistory(world, 'AAPL', { daysAgo: 1, count: 20 });
      await haveMinutes(world, 'AAPL');
      if (lastTrade) world.portfolio.lastTrades.set('MSFT', new Date(`${lastTrade}T00:00:00Z`));
      return { world, handler };
    }

    it('si su última vela es anterior a su última operación, completa el tramo que falta', async () => {
      const { world, handler } = await setupClosed(60, '2026-11-20');
      const last = lastDaily(world, 'MSFT');

      await handler.run();

      expect(dailyCalls(world, 'MSFT').map((call) => call.opts?.limit)).toEqual([
        gapLimit(last, IN_SESSION),
      ]);
      expect(world.candles.lastTime('1d', 'MSFT')).toBeGreaterThan(
        new Date('2026-11-20T00:00:00Z').getTime() / 1000,
      );
    });

    it('si la última vela llega a su última operación (con el margen de 7 días) no se pide nada: no se refresca', async () => {
      const { world, handler } = await setupClosed(12, '2026-11-20');

      await handler.run();

      expect(dailyCalls(world, 'MSFT')).toEqual([]);
    });

    it('una posición cerrada con velas antiguas pero sin operaciones conocidas no se refresca', async () => {
      const { world, handler } = await setupClosed(60, undefined);

      await handler.run();

      expect(dailyCalls(world, 'MSFT')).toEqual([]);
    });

    it('si su última operación es anterior a su última vela, tampoco se pide nada', async () => {
      const { world, handler } = await setupClosed(60, '2026-08-01');

      await handler.run();

      expect(dailyCalls(world, 'MSFT')).toEqual([]);
    });

    it('un fallo del proveedor pasa por el mismo freno de reintentos', async () => {
      const { world, handler } = await setupClosed(60, '2026-11-20');
      world.provider.candleErrors.set('MSFT', marketError('network'));

      for (let attempt = 0; attempt < 3; attempt++) {
        await expect(handler.run()).rejects.toThrow(/network/);
      }
      const fourth = await handler.run();

      expect(dailyCalls(world, 'MSFT')).toHaveLength(3);
      expect(fourth.detail).toBe('1 en espera tras fallos recientes');
    });
  });

  describe('freno de reintentos', () => {
    async function setupStale() {
      const { world, handler } = await setup(['AAPL']);
      await seedDailyHistory(world, 'AAPL', { daysAgo: 40, count: 30 });
      await haveMinutes(world, 'AAPL');
      return { world, handler };
    }

    it('si el proveedor falla sin parar, tras 3 intentos deja de pedir el hueco (el job sigue sin fallar)', async () => {
      const { world, handler } = await setupStale();
      world.provider.candleErrors.set('AAPL', marketError('network'));

      for (let attempt = 0; attempt < 3; attempt++) {
        await expect(handler.run()).rejects.toThrow(/network/);
      }
      world.logger.messages.length = 0;
      const fourth = await handler.run();

      expect(dailyCalls(world, 'AAPL')).toHaveLength(3);
      expect(fourth).toMatchObject({ failures: 0, detail: '1 en espera tras fallos recientes' });
      expect(world.logger.text('warn')).toContain('no se carga el histórico diario de AAPL');
    });

    it('si el proveedor no tiene velas posteriores, lo intenta una sola vez', async () => {
      const { world, handler } = await setupStale();
      world.provider.emptyCandles.add('AAPL');

      const first = await handler.run();
      const second = await handler.run();

      expect(first.failures).toBe(0);
      expect(dailyCalls(world, 'AAPL')).toHaveLength(1);
      expect(second.detail).toBe('1 en espera tras fallos recientes');
      expect(world.retryGuard.recorded).toEqual([{ symbol: 'AAPL', permanent: true }]);
      expect(world.logger.text('warn')).toContain('posteriores al');
    });

    it('pasadas 24 h vuelve a intentarlo', async () => {
      const { world, handler } = await setupStale();
      world.provider.emptyCandles.add('AAPL');
      await handler.run();
      world.retryGuard.expire();
      world.provider.emptyCandles.clear();

      await handler.run();

      expect(dailyCalls(world, 'AAPL')).toHaveLength(2);
      expect(world.candles.lastTime('1d', 'AAPL')).toBeGreaterThan(
        IN_SESSION.getTime() / 1000 - 2 * 86_400,
      );
    });

    it('budget_exhausted para el job y no cuenta como fallo del símbolo', async () => {
      const { world, handler } = await setupStale();
      world.provider.candleErrors.set('AAPL', marketError('budget_exhausted'));

      await expect(handler.run()).rejects.toBeInstanceOf(UnrecoverableError);

      expect(world.retryGuard.recorded).toEqual([]);
    });

    it('un símbolo bloqueado sigue cargando su intradía y los demás se reparan', async () => {
      const { world, handler } = await setup(['AAPL', 'MSFT']);
      await seedDailyHistory(world, 'AAPL', { daysAgo: 40, count: 30 });
      await seedDailyHistory(world, 'MSFT', { daysAgo: 40, count: 30 });
      world.retryGuard.failures.set('AAPL', 3);

      await handler.run();

      expect(dailyCalls(world, 'AAPL')).toEqual([]);
      expect(dailyCalls(world, 'MSFT')).toHaveLength(1);
      expect(
        world.provider.calls.getCandles.filter((c) => c.symbol === 'AAPL').map((c) => c.interval),
      ).toEqual(['1m']);
    });

    it('la carga inicial de un seguido sin velas no pasa por el freno', async () => {
      const { world, handler } = await setup(['AAPL']);
      world.retryGuard.failures.set('AAPL', 3);

      await handler.run();

      expect(world.candles.count('1d', 'AAPL')).toBeGreaterThan(0);
    });

    describe('carga inicial de un ETF irlandés (cuota de Alpha Vantage: 25 peticiones al día)', () => {
      const dailyOf = (world: World, symbol: string) =>
        world.provider.calls.getCandles.filter((c) => c.symbol === symbol && c.interval === '1d');

      it('sí pasa por el freno: con fallos recientes no se pide', async () => {
        const { world, handler } = await setup(['CSPX.L', 'AAPL']);
        world.retryGuard.failures.set('CSPX.L', 3);

        const summary = await handler.run();

        expect(dailyOf(world, 'CSPX.L')).toEqual([]);
        expect(world.candles.count('1d', 'AAPL')).toBeGreaterThan(0); // los demás cargan
        expect(summary.detail).toBe('1 en espera tras fallos recientes');
      });

      it('un fallo transitorio gasta 3 peticiones (los 3 intentos del job) y luego se frena 24 h', async () => {
        const { world, handler } = await setup(['VUSA.L']);
        world.provider.candleErrors.set('VUSA.L', marketError('network'));

        for (let attempt = 0; attempt < 3; attempt++) {
          await expect(handler.run()).rejects.toThrow(/network/);
        }
        const fourth = await handler.run();

        expect(dailyOf(world, 'VUSA.L')).toHaveLength(3);
        expect(fourth.detail).toBe('1 en espera tras fallos recientes');
        expect(await world.retryGuard.isBlocked('VUSA.L')).toBe(true);
      });

      it('un fallo transitorio suelto no lo frena: el siguiente intento lo vuelve a pedir', async () => {
        const { world, handler } = await setup(['VUSA.L']);
        world.provider.candleErrors.set('VUSA.L', marketError('network'));
        await expect(handler.run()).rejects.toThrow(/network/);
        world.provider.candleErrors.clear();

        await handler.run();

        expect(dailyOf(world, 'VUSA.L')).toHaveLength(2);
        expect(world.candles.count('1d', 'VUSA.L')).toBeGreaterThan(0);
        expect(await world.retryGuard.isBlocked('VUSA.L')).toBe(false);
      });

      it('rate_limit (el límite de frecuencia) y budget_exhausted no suman al freno: no es culpa del ETF', async () => {
        const { world, handler } = await setup(['VUSA.L']);

        world.provider.candleErrors.set('VUSA.L', marketError('rate_limit'));
        for (let attempt = 0; attempt < 4; attempt++) {
          await expect(handler.run()).rejects.toThrow(/rate_limit/);
        }
        world.provider.candleErrors.set('VUSA.L', marketError('budget_exhausted'));
        await expect(handler.run()).rejects.toBeInstanceOf(UnrecoverableError);

        expect(world.retryGuard.recorded).toEqual([]);
        expect(await world.retryGuard.isBlocked('VUSA.L')).toBe(false);
      });

      it('un fallo definitivo (not_found) gasta UNA petición y lo frena de golpe', async () => {
        const { world, handler } = await setup(['VUSA.L']);
        world.provider.candleErrors.set('VUSA.L', marketError('not_found'));

        await expect(handler.run()).rejects.toThrow();
        await handler.run();

        expect(dailyOf(world, 'VUSA.L')).toHaveLength(1);
        expect(world.retryGuard.recorded).toEqual([{ symbol: 'VUSA.L', permanent: true }]);
      });
    });
  });
});
