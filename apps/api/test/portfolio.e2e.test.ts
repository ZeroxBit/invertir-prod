import { ConflictException, NotFoundException, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  isInsufficientQuantityError,
  type ApiErrorBody,
  type PortfolioHistoryResponse,
  type PortfolioResponse,
  type PortfolioTransaction,
  type TransactionsResponse,
} from '@invertir/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { CLOCK } from '../src/common/clock';
import { InsufficientQuantityException } from '../src/portfolio/portfolio.errors';
import { PortfolioService } from '../src/portfolio/portfolio.service';
import { TransactionsService } from '../src/portfolio/transactions.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { useTimeZone } from '../src/common/time-zone.test-utils';
import { createFakeRedis, withFakeRedis } from './helpers/fake-redis';

/** Pruebas HTTP del portafolio con los servicios y Redis simulados (sin BD ni Redis reales). */

/** 12:00 UTC del 1 de abril de 2026: en la zona del sistema de los tests (UTC-5) son las 07:00 del mismo día. */
const NOW = new Date('2026-04-01T12:00:00.000Z');

const transaction: PortfolioTransaction = {
  id: 7,
  instrument: {
    symbol: 'AAPL',
    name: 'Apple Inc.',
    exchange: 'NASDAQ',
    type: 'stock',
    currency: 'USD',
    micCode: 'XNGS',
  },
  type: 'buy',
  date: '2026-03-02',
  quantity: '10',
  price: '150.25',
  amount: null,
  fee: '0',
  splitFrom: null,
  splitTo: null,
  fxRate: null,
  note: null,
  createdAt: '2026-04-01T12:00:00.000Z',
  updatedAt: '2026-04-01T12:00:00.000Z',
};

const buyBody = (overrides: Record<string, unknown> = {}) => ({
  type: 'buy',
  symbol: 'AAPL',
  date: '2026-03-02',
  quantity: '10',
  price: '150.25',
  ...overrides,
});

describe('Portafolio (HTTP, servicios y Redis simulados)', () => {
  useTimeZone('America/Bogota');
  let app: INestApplication;
  const redis = createFakeRedis();
  const transactions = {
    list: vi.fn<TransactionsService['list']>(),
    create: vi.fn<TransactionsService['create']>(),
    update: vi.fn<TransactionsService['update']>(),
    remove: vi.fn<TransactionsService['remove']>(),
  };
  const portfolio = {
    getPortfolio: vi.fn<PortfolioService['getPortfolio']>(),
    getHistory: vi.fn<PortfolioService['getHistory']>(),
  };
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    const moduleRef = await withFakeRedis(
      Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(PrismaService)
        .useValue({ isHealthy: vi.fn() })
        .overrideProvider(TransactionsService)
        .useValue(transactions)
        .overrideProvider(PortfolioService)
        .useValue(portfolio)
        .overrideProvider(CLOCK)
        .useValue(() => NOW),
      redis,
    ).compile();
    app = moduleRef.createNestApplication();
    configureApp(app, { corsOrigin: 'http://localhost:3200' });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    for (const mock of [...Object.values(transactions), ...Object.values(portfolio)]) {
      mock.mockReset();
    }
    transactions.list.mockResolvedValue({ items: [transaction], nextCursor: null });
    transactions.create.mockResolvedValue(transaction);
    transactions.update.mockResolvedValue(transaction);
    transactions.remove.mockResolvedValue(undefined);
  });

  describe('GET /api/v1/portfolio/transactions', () => {
    it('200 con la página, no-store, y los filtros ya validados llegan al servicio', async () => {
      const response = await http()
        .get(
          '/api/v1/portfolio/transactions?symbol=%20aapl&type=sell&from=2026-01-01&to=2026-03-31&limit=10',
        )
        .expect(200);

      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body as TransactionsResponse).toEqual({
        items: [transaction],
        nextCursor: null,
      });
      expect(transactions.list).toHaveBeenCalledWith(
        expect.objectContaining({
          symbol: 'AAPL',
          type: 'sell',
          from: '2026-01-01',
          to: '2026-03-31',
          limit: 10,
        }),
      );
    });

    it.each([
      ['un tipo desconocido', 'type=transfer'],
      ['una fecha imposible', 'from=2026-02-30'],
      ['un rango al revés', 'from=2026-03-02&to=2026-03-01'],
      ['un límite fuera de rango', 'limit=0'],
      ['un símbolo inválido', 'symbol=A$B'],
      ['un parámetro desconocido', 'page=2'],
    ])('400 con %s, sin llamar al servicio', async (_name, query) => {
      const response = await http().get(`/api/v1/portfolio/transactions?${query}`).expect(400);
      expect((response.body as ApiErrorBody).statusCode).toBe(400);
      expect(transactions.list).not.toHaveBeenCalled();
    });
  });

  describe('POST /api/v1/portfolio/transactions', () => {
    it('201 con la operación, no-store, y el servicio recibe los datos limpios', async () => {
      const response = await http()
        .post('/api/v1/portfolio/transactions')
        .send(buyBody({ symbol: ' aapl ', note: '  primera ' }))
        .expect(201);

      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).toEqual(transaction);
      expect(transactions.create).toHaveBeenCalledWith({
        symbol: 'AAPL',
        type: 'buy',
        date: '2026-03-02',
        quantity: '10',
        price: '150.25',
        amount: null,
        fee: '0',
        splitFrom: null,
        splitTo: null,
        fxRate: null,
        note: 'primera',
      });
    });

    it.each([
      [
        'un campo que no toca',
        buyBody({ amount: '5' }),
        'El campo "amount" no es válido para una compra',
      ],
      [
        'una fecha futura',
        buyBody({ date: '2026-04-02' }),
        'date no puede ser futura (hoy es 2026-04-01)',
      ],
      [
        'un número en vez de texto',
        buyBody({ quantity: 10 }),
        'quantity debe ser un texto decimal',
      ],
      ['notación científica', buyBody({ price: '1e3' }), 'price debe ser un texto decimal'],
      ['un tipo desconocido', buyBody({ type: 'gift' }), 'type es obligatorio y debe ser uno de'],
    ])(
      '400 con %s: el mensaje está en español y no se llama al servicio',
      async (_name, body, text) => {
        const response = await http().post('/api/v1/portfolio/transactions').send(body).expect(400);

        expect([(response.body as ApiErrorBody).message].flat().join(' ')).toContain(text);
        expect(transactions.create).not.toHaveBeenCalled();
      },
    );

    it('un cuerpo que no es un objeto: 400', async () => {
      await http()
        .post('/api/v1/portfolio/transactions')
        .set('Content-Type', 'application/json')
        .send('[1,2]')
        .expect(400);
      await http().post('/api/v1/portfolio/transactions').expect(400);
    });

    it('"hoy" es el del sistema: la fecha de hoy vale y la de mañana no', async () => {
      await http()
        .post('/api/v1/portfolio/transactions')
        .send(buyBody({ date: '2026-04-01' }))
        .expect(201);
      await http()
        .post('/api/v1/portfolio/transactions')
        .send(buyBody({ date: '2026-04-02' }))
        .expect(400);
    });

    it('404 si el instrumento no existe', async () => {
      transactions.create.mockRejectedValue(new NotFoundException('No existe el instrumento ZZZ'));
      const response = await http()
        .post('/api/v1/portfolio/transactions')
        .send(buyBody({ symbol: 'ZZZ' }))
        .expect(404);
      expect((response.body as ApiErrorBody).message).toBe('No existe el instrumento ZZZ');
    });

    it('409 insufficient_quantity: el cuerpo llega tal cual, con el código y los detalles', async () => {
      const details = { symbol: 'AAPL', date: '2026-03-02', available: '5', requested: '8' };
      transactions.create.mockRejectedValue(
        new InsufficientQuantityException(
          'No puedes vender 8 AAPL el 2 de marzo de 2026: ese día solo tenías 5.',
          details,
        ),
      );

      const response = await http()
        .post('/api/v1/portfolio/transactions')
        .send(buyBody({ type: 'sell' }))
        .expect(409);

      expect(isInsufficientQuantityError(response.body)).toBe(true);
      expect(response.body).toEqual({
        statusCode: 409,
        error: 'Conflict',
        code: 'insufficient_quantity',
        message: 'No puedes vender 8 AAPL el 2 de marzo de 2026: ese día solo tenías 5.',
        details,
      });
    });

    it('un 409 corriente conserva su mensaje', async () => {
      transactions.create.mockRejectedValue(new ConflictException('otro conflicto'));
      const response = await http()
        .post('/api/v1/portfolio/transactions')
        .send(buyBody())
        .expect(409);
      expect((response.body as ApiErrorBody).message).toBe('otro conflicto');
    });
  });

  describe('PUT /api/v1/portfolio/transactions/:id', () => {
    it('200 con la operación; el id llega como número', async () => {
      const response = await http()
        .put('/api/v1/portfolio/transactions/7')
        .send(buyBody({ quantity: '12' }))
        .expect(200);

      expect(response.body).toEqual(transaction);
      expect(transactions.update).toHaveBeenCalledWith(
        7,
        expect.objectContaining({ quantity: '12' }),
      );
    });

    it.each(['0', '-1', 'abc', '1.5', '99999999999'])('400 con el id "%s"', async (id) => {
      await http().put(`/api/v1/portfolio/transactions/${id}`).send(buyBody()).expect(400);
      expect(transactions.update).not.toHaveBeenCalled();
    });

    it('400 si el cuerpo no es válido (el tipo es obligatorio también al reemplazar)', async () => {
      await http().put('/api/v1/portfolio/transactions/7').send({ quantity: '1' }).expect(400);
    });

    it('404 si no existe', async () => {
      transactions.update.mockRejectedValue(new NotFoundException('No existe la operación 7'));
      await http().put('/api/v1/portfolio/transactions/7').send(buyBody()).expect(404);
    });
  });

  describe('DELETE /api/v1/portfolio/transactions/:id', () => {
    it('204 sin cuerpo y con no-store', async () => {
      const response = await http().delete('/api/v1/portfolio/transactions/7').expect(204);
      expect(response.text).toBe('');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(transactions.remove).toHaveBeenCalledWith(7);
    });

    it('400 con un id inválido y 404 si no existe', async () => {
      await http().delete('/api/v1/portfolio/transactions/abc').expect(400);
      transactions.remove.mockRejectedValue(new NotFoundException('No existe la operación 7'));
      await http().delete('/api/v1/portfolio/transactions/7').expect(404);
    });

    it('el 409 de borrar una compra ya vendida llega con su cuerpo', async () => {
      transactions.remove.mockRejectedValue(
        new InsufficientQuantityException('No se puede borrar esta operación: ...', {
          symbol: 'AAPL',
          date: '2026-03-05',
          available: '0',
          requested: '4',
        }),
      );
      const response = await http().delete('/api/v1/portfolio/transactions/7').expect(409);
      expect((response.body as { code: string }).code).toBe('insufficient_quantity');
    });
  });

  describe('GET /api/v1/portfolio y /history', () => {
    const portfolioBody = { currency: 'USD', positions: [] } as unknown as PortfolioResponse;
    const historyBody: PortfolioHistoryResponse = { currency: 'USD', range: '1Y', points: [] };

    beforeEach(() => {
      portfolio.getPortfolio.mockResolvedValue(portfolioBody);
      portfolio.getHistory.mockResolvedValue(historyBody);
    });

    it('GET /portfolio: 200, no-store y USD por defecto (el servicio decide)', async () => {
      const response = await http().get('/api/v1/portfolio').expect(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).toEqual(portfolioBody);
      expect(portfolio.getPortfolio).toHaveBeenCalledWith(undefined);
    });

    it('GET /portfolio?currency=MXN', async () => {
      await http().get('/api/v1/portfolio?currency=MXN').expect(200);
      expect(portfolio.getPortfolio).toHaveBeenCalledWith('MXN');
    });

    it.each(['EUR', 'usd', ''])('GET /portfolio?currency=%s: 400', async (currency) => {
      const response = await http().get(`/api/v1/portfolio?currency=${currency}`).expect(400);
      expect([(response.body as ApiErrorBody).message].flat().join(' ')).toContain(
        'currency debe ser uno de: USD, MXN',
      );
      expect(portfolio.getPortfolio).not.toHaveBeenCalled();
    });

    it('GET /portfolio/history: 200, no-store y los parámetros llegan al servicio', async () => {
      const response = await http()
        .get('/api/v1/portfolio/history?currency=MXN&range=3M')
        .expect(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).toEqual(historyBody);
      expect(portfolio.getHistory).toHaveBeenCalledWith('MXN', '3M');
    });

    it.each(['range=2Y', 'range=1y', 'currency=EUR', 'x=1'])(
      'GET /portfolio/history?%s: 400',
      async (query) => {
        await http().get(`/api/v1/portfolio/history?${query}`).expect(400);
        expect(portfolio.getHistory).not.toHaveBeenCalled();
      },
    );

    it('la ruta /portfolio/history no se confunde con /portfolio/transactions', async () => {
      await http().get('/api/v1/portfolio/history').expect(200);
      await http().get('/api/v1/portfolio/transactions').expect(200);
      expect(portfolio.getHistory).toHaveBeenCalledTimes(1);
      expect(transactions.list).toHaveBeenCalledTimes(1);
    });
  });
});
