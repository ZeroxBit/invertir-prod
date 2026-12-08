import {
  MAX_OPEN_POSITIONS,
  TRACKING_CHANNEL,
  isInsufficientQuantityError,
  type PortfolioTransaction,
  type TrackingEvent,
} from '@invertir/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { listenToChannel, startTestApi, type TestApi } from './harness';

const buy = (overrides: Record<string, unknown> = {}) => ({
  type: 'buy',
  symbol: 'AAPL',
  date: '2026-01-15',
  quantity: '10',
  price: '150',
  ...overrides,
});
const sell = (overrides: Record<string, unknown> = {}) =>
  buy({ type: 'sell', date: '2026-02-10', quantity: '5', price: '160', ...overrides });
const dividend = (overrides: Record<string, unknown> = {}) => ({
  type: 'dividend',
  symbol: 'AAPL',
  date: '2026-02-20',
  amount: '12.5',
  ...overrides,
});

describe('Operaciones del portafolio: validación cronológica (integración: API real + PostgreSQL + Redis)', () => {
  let api: TestApi;
  let tracking: Awaited<ReturnType<typeof listenToChannel<TrackingEvent>>>;

  const create = (body: object) =>
    request(api.baseUrl).post('/api/v1/portfolio/transactions').send(body);
  const update = (id: number, body: object) =>
    request(api.baseUrl).put(`/api/v1/portfolio/transactions/${id}`).send(body);
  const remove = (id: number) =>
    request(api.baseUrl).delete(`/api/v1/portfolio/transactions/${id}`);
  /** Crea una operación que debe salir bien y devuelve su id. */
  const created = async (body: object): Promise<number> =>
    ((await create(body).expect(201)).body as PortfolioTransaction).id;
  const count = () => api.prisma.transaction.count();

  beforeAll(async () => {
    api = await startTestApi();
    tracking = await listenToChannel<TrackingEvent>(TRACKING_CHANNEL);
  });

  afterAll(async () => {
    await api.prisma.transaction.deleteMany();
    tracking.stop();
    await api.stop();
  });

  beforeEach(async () => {
    await api.prisma.transaction.deleteMany();
    tracking.messages.length = 0;
  });

  describe('ventas', () => {
    it('vender más de lo que se tiene: 409 insufficient_quantity con el mensaje listo para mostrar', async () => {
      await created(buy());
      const response = await create(sell({ quantity: '10.5' })).expect(409);

      expect(response.body).toEqual({
        statusCode: 409,
        error: 'Conflict',
        code: 'insufficient_quantity',
        message: 'No puedes vender 10.5 AAPL el 10 de febrero de 2026: ese día solo tenías 10.',
        details: { symbol: 'AAPL', date: '2026-02-10', available: '10', requested: '10.5' },
      });
      expect(isInsufficientQuantityError(response.body)).toBe(true);
      // No se guardó nada, y no se avisó al worker de ningún cambio.
      expect(await count()).toBe(1);
      expect(tracking.messages).toHaveLength(1); // solo el de la compra
    });

    it('vender justo todo lo que se tiene sale bien; una unidad más, no', async () => {
      await created(buy({ quantity: '0.00000001' }));
      await created(sell({ quantity: '0.00000001' }));
      await create(sell({ date: '2026-02-11', quantity: '0.00000001' })).expect(409);
    });

    it('vender antes de comprar: no tenías ninguna', async () => {
      await created(buy({ date: '2026-02-01' }));
      const response = await create(sell({ date: '2026-01-20' })).expect(409);
      expect((response.body as { message: string }).message).toBe(
        'No puedes vender 5 AAPL el 20 de enero de 2026: ese día no tenías ninguna.',
      );
      expect(response.body).toMatchObject({ details: { available: '0', requested: '5' } });
    });

    it('un split cambia lo que se tiene a partir de su fecha', async () => {
      await created(buy());
      await created({
        type: 'split',
        symbol: 'AAPL',
        date: '2026-02-01',
        splitFrom: 1,
        splitTo: 2,
      });

      await created(sell({ date: '2026-02-05', quantity: '20' }));
      const response = await create(sell({ date: '2026-02-06', quantity: '1' })).expect(409);
      expect(response.body).toMatchObject({
        code: 'insufficient_quantity',
        details: { available: '0', requested: '1' },
      });
      // Antes del split solo había 10.
      await create(sell({ date: '2026-01-30', quantity: '11' })).expect(409);
    });

    it('vender en una fecha anterior a otra venta ya guardada revisa las dos', async () => {
      await created(buy());
      await created(sell({ date: '2026-03-01', quantity: '8' }));
      // Vender 5 el 20 de febrero dejaría la venta del 1 de marzo sin cobertura (10 - 5 = 5 < 8).
      const response = await create(sell({ date: '2026-02-20', quantity: '5' })).expect(409);
      expect(response.body).toMatchObject({
        code: 'insufficient_quantity',
        details: { symbol: 'AAPL', date: '2026-03-01', available: '5', requested: '8' },
      });
      expect((response.body as { message: string }).message).toContain(
        'No se puede guardar este cambio: la venta de 8 AAPL del 1 de marzo de 2026',
      );
    });

    it('ventas simultáneas: solo caben las que se pueden cubrir, el resto recibe 409', async () => {
      await created(buy({ quantity: '10' }));
      tracking.messages.length = 0;

      const responses = await Promise.all(
        Array.from({ length: 8 }, (_unused, i) =>
          create(sell({ date: `2026-02-${String(10 + i).padStart(2, '0')}`, quantity: '5' })),
        ),
      );
      const statuses = responses.map((response) => response.status).sort();
      // 10 unidades: caben exactamente dos ventas de 5.
      expect(statuses).toEqual([201, 201, 409, 409, 409, 409, 409, 409]);
      for (const response of responses.filter((r) => r.status === 409)) {
        expect(isInsufficientQuantityError(response.body)).toBe(true);
      }
      const sold = await api.prisma.transaction.aggregate({
        where: { type: 'sell' },
        _sum: { quantity: true },
      });
      expect(sold._sum.quantity?.toFixed()).toBe('10');
      await tracking.waitFor(2);
    });

    it('vender y borrar la compra a la vez: nunca queda una venta sin compra', async () => {
      for (let round = 0; round < 5; round += 1) {
        await api.prisma.transaction.deleteMany();
        const buyId = await created(buy({ quantity: '10' }));
        const [sold, deleted] = await Promise.all([
          create(sell({ quantity: '10' })),
          remove(buyId),
        ]);
        // Uno de los dos gana: o se vende (y la compra no se puede borrar) o se borra (y no se puede vender).
        const outcome = `${sold.status}/${deleted.status}`;
        expect(['201/409', '409/204']).toContain(outcome);
        const remaining = await api.prisma.transaction.findMany({ orderBy: { id: 'asc' } });
        const types = remaining.map((row) => row.type);
        expect(types.includes('sell') && !types.includes('buy')).toBe(false);
      }
    });
  });

  describe('borrar y editar una compra', () => {
    it('borrar una compra que ya se vendió: 409 que explica que el problema es la venta posterior', async () => {
      const buyId = await created(buy());
      await created(sell({ quantity: '4' }));

      const response = await remove(buyId).expect(409);
      expect(response.body).toEqual({
        statusCode: 409,
        error: 'Conflict',
        code: 'insufficient_quantity',
        message:
          'No se puede borrar esta operación: la venta de 4 AAPL del 10 de febrero de 2026 se quedaría sin unidades suficientes (no tendrías ninguna). Ajusta o borra antes esa venta.',
        details: { symbol: 'AAPL', date: '2026-02-10', available: '0', requested: '4' },
      });
      expect(await count()).toBe(2);
    });

    it('borrar una de dos compras: sale bien si la otra cubre las ventas, y no si no', async () => {
      const first = await created(buy({ date: '2026-01-10', quantity: '6' }));
      const second = await created(buy({ date: '2026-01-12', quantity: '6' }));
      await created(sell({ quantity: '8' }));

      await remove(first).expect(409);
      await remove(second).expect(409);
      expect(await count()).toBe(3);
      // Vendiendo menos, ya se puede borrar una.
      const sellId = (await api.prisma.transaction.findFirstOrThrow({ where: { type: 'sell' } }))
        .id;
      await update(sellId, sell({ quantity: '6' })).expect(200);
      await remove(first).expect(204);
    });

    it('bajar la cantidad de una compra por debajo de lo vendido: 409; hasta lo vendido, 200', async () => {
      const buyId = await created(buy());
      await created(sell({ quantity: '6' }));

      const response = await update(buyId, buy({ quantity: '5' })).expect(409);
      expect(response.body).toMatchObject({
        code: 'insufficient_quantity',
        details: { symbol: 'AAPL', date: '2026-02-10', available: '5', requested: '6' },
      });
      expect((response.body as { message: string }).message).toContain(
        'No se puede guardar este cambio',
      );
      await update(buyId, buy({ quantity: '6' })).expect(200);
    });

    it('mover una compra a una fecha posterior a su venta: 409', async () => {
      const buyId = await created(buy());
      await created(sell());
      await update(buyId, buy({ date: '2026-03-01' })).expect(409);
      // La operación sigue como estaba.
      const stored = await api.prisma.transaction.findUniqueOrThrow({ where: { id: buyId } });
      expect(stored.tradeDate.toISOString().slice(0, 10)).toBe('2026-01-15');
    });

    it('editar una venta para vender más de lo que había: 409 sobre la propia venta', async () => {
      await created(buy());
      const sellId = await created(sell({ quantity: '4' }));
      const response = await update(sellId, sell({ quantity: '11' })).expect(409);
      expect((response.body as { message: string }).message).toBe(
        'No puedes vender 11 AAPL el 10 de febrero de 2026: ese día solo tenías 10.',
      );
    });
  });

  describe('editar con cambio de símbolo', () => {
    it('sacar una compra de AAPL que cubre una venta: 409 sobre AAPL (el instrumento viejo)', async () => {
      const buyId = await created(buy());
      await created(sell({ quantity: '4' }));

      const response = await update(buyId, buy({ symbol: 'MSFT' })).expect(409);
      expect(response.body).toMatchObject({
        code: 'insufficient_quantity',
        details: { symbol: 'AAPL', requested: '4', available: '0' },
      });
    });

    it('pasar una venta a otro instrumento donde no se tiene nada: 409 sobre el nuevo', async () => {
      await created(buy());
      const sellId = await created(sell({ quantity: '4' }));

      const response = await update(sellId, sell({ symbol: 'MSFT', quantity: '4' })).expect(409);
      expect(response.body).toMatchObject({
        code: 'insufficient_quantity',
        details: { symbol: 'MSFT', date: '2026-02-10', available: '0', requested: '4' },
      });
      expect((response.body as { message: string }).message).toBe(
        'No puedes vender 4 MSFT el 10 de febrero de 2026: ese día no tenías ninguna.',
      );
    });

    it('cambiar el símbolo de una compra sin ventas: 200, y las dos posiciones quedan bien', async () => {
      const buyId = await created(buy());
      tracking.messages.length = 0;

      const response = await update(buyId, buy({ symbol: 'MSFT' })).expect(200);
      expect((response.body as PortfolioTransaction).instrument.symbol).toBe('MSFT');
      // Ahora se puede vender MSFT y ya no AAPL.
      await created(sell({ symbol: 'MSFT', quantity: '3' }));
      await create(sell({ symbol: 'AAPL', quantity: '1' })).expect(409);
      expect(tracking.messages.length).toBeGreaterThan(0);
    });

    it('mover una venta y su compra a otro instrumento en dos pasos válidos', async () => {
      const buyId = await created(buy());
      const sellId = await created(sell({ quantity: '4' }));
      // Primero la venta no puede ir sola; se mueve la compra y falla; se borra la venta y se mueve.
      await update(buyId, buy({ symbol: 'MSFT' })).expect(409);
      await remove(sellId).expect(204);
      await update(buyId, buy({ symbol: 'MSFT' })).expect(200);
    });
  });

  describe('dividendos', () => {
    it('sin una compra anterior: 409 dividend_without_position', async () => {
      const response = await create(dividend()).expect(409);
      expect(response.body).toEqual({
        statusCode: 409,
        error: 'Conflict',
        code: 'dividend_without_position',
        message:
          'No puedes registrar un dividendo de AAPL el 20 de febrero de 2026: ese día todavía no tenías ninguna posición (falta una compra anterior).',
        details: { symbol: 'AAPL', date: '2026-02-20' },
      });
      expect(await count()).toBe(0);
    });

    it('antes de la compra: 409; después: 201', async () => {
      await created(buy({ date: '2026-02-01' }));
      await create(dividend({ date: '2026-01-31' })).expect(409);
      await created(dividend({ date: '2026-02-01' }));
    });

    it('con la posición ya vendida del todo es válido: un dividendo se puede cobrar más tarde', async () => {
      await created(buy());
      await created(sell({ quantity: '10' }));
      await created(dividend({ date: '2026-02-15' }));
    });

    it('borrar la compra de la que cuelga un dividendo: 409 que habla del dividendo', async () => {
      const buyId = await created(buy());
      await created(dividend());
      const response = await remove(buyId).expect(409);
      expect(response.body).toMatchObject({
        code: 'dividend_without_position',
        details: { symbol: 'AAPL', date: '2026-02-20' },
      });
      expect((response.body as { message: string }).message).toBe(
        'No se puede borrar esta operación: el dividendo de AAPL del 20 de febrero de 2026 se quedaría sin una compra anterior. Ajusta o borra antes ese dividendo.',
      );
    });
  });

  describe('máximo de posiciones abiertas', () => {
    /** Abre `count` posiciones de relleno (FV01...) directamente en la base de datos. */
    async function openPositions(total: number): Promise<void> {
      const fillers = await api.prisma.instrument.findMany({
        where: { symbol: { startsWith: 'FV' } },
        orderBy: { symbol: 'asc' },
        take: total,
        select: { id: true },
      });
      await api.prisma.transaction.createMany({
        data: fillers.map((instrument) => ({
          instrumentId: instrument.id,
          type: 'buy' as const,
          tradeDate: new Date('2026-01-10T00:00:00.000Z'),
          quantity: 1,
          price: 10,
        })),
      });
    }

    it(`la posición ${MAX_OPEN_POSITIONS + 1} se rechaza, pero se puede comprar más de una que ya se tiene`, async () => {
      await openPositions(MAX_OPEN_POSITIONS);

      const response = await create(buy({ symbol: 'AAPL' })).expect(409);
      expect(response.body).toEqual({
        statusCode: 409,
        error: 'Conflict',
        code: 'max_open_positions',
        message: `Has alcanzado el máximo de ${MAX_OPEN_POSITIONS} posiciones abiertas: vende alguna antes de abrir otra`,
        details: { maxOpenPositions: MAX_OPEN_POSITIONS },
      });
      expect(await count()).toBe(MAX_OPEN_POSITIONS);

      // Comprar más de una que ya está abierta no abre otra.
      await created(buy({ symbol: 'FV01', date: '2026-01-20' }));
      // Cerrar una deja sitio para otra.
      await created(sell({ symbol: 'FV02', date: '2026-01-20', quantity: '1' }));
      await created(buy({ symbol: 'AAPL' }));
    });

    it('con el máximo, una venta o un dividendo no se bloquean', async () => {
      await openPositions(MAX_OPEN_POSITIONS);
      await created(dividend({ symbol: 'FV03', date: '2026-01-20', amount: '1' }));
      await created(sell({ symbol: 'FV03', date: '2026-01-20', quantity: '0.5' }));
    });

    it('aperturas simultáneas con una sola plaza libre: solo una sale bien', async () => {
      await openPositions(MAX_OPEN_POSITIONS - 1);
      const symbols = ['AAPL', 'MSFT', 'NVDA', 'TSLA', 'AMZN'];

      const responses = await Promise.all(symbols.map((symbol) => create(buy({ symbol }))));
      expect(responses.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409]);
      expect(await count()).toBe(MAX_OPEN_POSITIONS);
    });
  });

  describe('eventos de seguimiento', () => {
    it('cada cambio que sale bien publica uno y los rechazados, ninguno', async () => {
      const buyId = await created(buy());
      await tracking.waitFor(1);
      await created(sell({ quantity: '4' }));
      await tracking.waitFor(2);
      await remove(buyId).expect(409);
      await update(buyId, buy({ quantity: '1' })).expect(409);
      await update(buyId, buy({ quantity: '12' })).expect(200);
      await tracking.waitFor(3);
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(tracking.messages).toHaveLength(3);
      expect(tracking.messages.every((event) => event.reason === 'portfolio')).toBe(true);
    });
  });
});
