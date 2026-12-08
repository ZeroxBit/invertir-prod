import { ConflictException, NotFoundException, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { MAX_ALERTS, type AlertItem, type AlertPreview, type ApiErrorBody } from '@invertir/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { AlertsService, DUPLICATE_ERROR } from '../src/alerts/alerts.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createFakeRedis, withFakeRedis } from './helpers/fake-redis';

/** Pruebas HTTP de las alertas con el servicio y Redis simulados (sin BD ni Redis reales). */

const item: AlertItem = {
  id: 3,
  instrument: {
    symbol: 'AAPL',
    name: 'Apple Inc.',
    exchange: 'NASDAQ',
    type: 'stock',
    currency: 'USD',
    micCode: 'XNGS',
  },
  condition: { kind: 'price', direction: 'above', threshold: '200' },
  status: 'active',
  armed: true,
  note: null,
  lastValue: null,
  lastEvaluatedAt: null,
  triggeredAt: null,
  triggeredValue: null,
  createdAt: '2026-04-01T12:00:00.000Z',
};

const createBody = (overrides: Record<string, unknown> = {}) => ({
  symbol: 'AAPL',
  condition: { kind: 'price', direction: 'above', threshold: '200' },
  ...overrides,
});

const messageOf = (body: unknown): string => [(body as ApiErrorBody).message].flat().join(' ');

describe('Alertas (HTTP, servicio y Redis simulados)', () => {
  let app: INestApplication;
  const redis = createFakeRedis();
  const alerts = {
    list: vi.fn<AlertsService['list']>(),
    preview: vi.fn<AlertsService['preview']>(),
    create: vi.fn<AlertsService['create']>(),
    update: vi.fn<AlertsService['update']>(),
    remove: vi.fn<AlertsService['remove']>(),
  };
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    const moduleRef = await withFakeRedis(
      Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(PrismaService)
        .useValue({ isHealthy: vi.fn() })
        .overrideProvider(AlertsService)
        .useValue(alerts),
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
    for (const mock of Object.values(alerts)) mock.mockReset();
    alerts.list.mockResolvedValue({
      items: [item],
      max: MAX_ALERTS,
      quoteIntervalSeconds: 60,
      marketDataKind: 'real',
    });
    alerts.create.mockResolvedValue(item);
    alerts.update.mockResolvedValue(item);
    alerts.remove.mockResolvedValue(undefined);
    alerts.preview.mockResolvedValue({
      value: 190.5,
      reference: 200,
      met: false,
      at: '2026-04-01T15:00:00.000Z',
    });
  });

  describe('GET /api/v1/alerts', () => {
    it('200 con la lista y no-store; el símbolo se normaliza', async () => {
      const response = await http().get('/api/v1/alerts?symbol=%20aapl').expect(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).toMatchObject({
        items: [item],
        max: MAX_ALERTS,
        quoteIntervalSeconds: 60,
      });
      expect(alerts.list).toHaveBeenCalledWith('AAPL');
    });

    it('sin símbolo pide todas, y un símbolo inválido o un parámetro desconocido es un 400', async () => {
      await http().get('/api/v1/alerts').expect(200);
      expect(alerts.list).toHaveBeenCalledWith(undefined);
      await http().get('/api/v1/alerts?symbol=A$B').expect(400);
      await http().get('/api/v1/alerts?status=active').expect(400);
    });
  });

  describe('POST /api/v1/alerts/preview', () => {
    it('200 (no 201: no crea nada) con el valor, la referencia, si se cumple y la hora', async () => {
      const response = await http().post('/api/v1/alerts/preview').send(createBody()).expect(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body as AlertPreview).toEqual({
        value: 190.5,
        reference: 200,
        met: false,
        at: '2026-04-01T15:00:00.000Z',
      });
      expect(alerts.preview).toHaveBeenCalledWith({
        symbol: 'AAPL',
        condition: { kind: 'price', direction: 'above', threshold: '200' },
        note: null,
      });
      expect(alerts.create).not.toHaveBeenCalled();
    });

    it('valida igual que al crear: 400 y el servicio no se llama', async () => {
      const response = await http()
        .post('/api/v1/alerts/preview')
        .send(createBody({ condition: { kind: 'price', direction: 'above', threshold: '0' } }))
        .expect(400);
      expect(messageOf(response.body)).toContain('condition.threshold');
      expect(alerts.preview).not.toHaveBeenCalled();
    });

    it('404 con un instrumento que no existe', async () => {
      alerts.preview.mockRejectedValue(new NotFoundException('No existe el instrumento ZZZ'));
      await http()
        .post('/api/v1/alerts/preview')
        .send(createBody({ symbol: 'ZZZ' }))
        .expect(404);
    });
  });

  describe('POST /api/v1/alerts', () => {
    it('201 con la alerta y no-store', async () => {
      const response = await http()
        .post('/api/v1/alerts')
        .send(createBody({ note: ' hola ' }))
        .expect(201);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).toEqual(item);
      expect(alerts.create).toHaveBeenCalledWith(
        expect.objectContaining({ symbol: 'AAPL', note: 'hola' }),
      );
    });

    it.each([
      [
        'la media móvil con umbral',
        { kind: 'sma', direction: 'above', period: 20, threshold: '5' },
        'condition.threshold',
      ],
      [
        'un periodo que no existe',
        { kind: 'sma', direction: 'above', period: 30 },
        'condition.period',
      ],
      [
        'el RSI de 100',
        { kind: 'rsi', direction: 'below', threshold: '100' },
        'condition.threshold',
      ],
      [
        'cambio % por debajo con signo positivo',
        { kind: 'change_percent', direction: 'below', threshold: '3' },
        'condition.threshold',
      ],
      [
        'un tipo desconocido',
        { kind: 'volume', direction: 'above', threshold: '1' },
        'condition.kind',
      ],
    ])('400 con %s', async (_name, condition, text) => {
      const response = await http()
        .post('/api/v1/alerts')
        .send(createBody({ condition }))
        .expect(400);
      expect(messageOf(response.body)).toContain(text);
      expect(alerts.create).not.toHaveBeenCalled();
    });

    it('400 con una nota demasiado larga o un campo de más, y 400 sin cuerpo', async () => {
      await http()
        .post('/api/v1/alerts')
        .send(createBody({ note: 'x'.repeat(201) }))
        .expect(400);
      await http()
        .post('/api/v1/alerts')
        .send(createBody({ status: 'paused' }))
        .expect(400);
      await http().post('/api/v1/alerts').expect(400);
    });

    it('409 por duplicada y por el máximo, con su mensaje', async () => {
      alerts.create.mockRejectedValue(new ConflictException(DUPLICATE_ERROR));
      const response = await http().post('/api/v1/alerts').send(createBody()).expect(409);
      expect((response.body as ApiErrorBody).message).toBe(DUPLICATE_ERROR);
    });
  });

  describe('PATCH /api/v1/alerts/:id', () => {
    it('200 con la alerta; el id llega como número', async () => {
      const response = await http()
        .patch('/api/v1/alerts/3')
        .send({ status: 'paused' })
        .expect(200);
      expect(response.body).toEqual(item);
      expect(alerts.update).toHaveBeenCalledWith(3, { status: 'paused' });
    });

    it('admite cambiar la condición y la nota (null la borra)', async () => {
      await http()
        .patch('/api/v1/alerts/3')
        .send({ condition: { kind: 'sma', direction: 'below', period: 200 }, note: null })
        .expect(200);
      expect(alerts.update).toHaveBeenCalledWith(3, {
        condition: { kind: 'sma', direction: 'below', period: 200 },
        note: null,
      });
    });

    it.each([
      ['un cuerpo vacío', {}],
      ['status "triggered"', { status: 'triggered' }],
      ['un campo que no se puede cambiar', { symbol: 'MSFT' }],
      ['una condición inválida', { condition: { kind: 'price', direction: 'above' } }],
    ])('400 con %s', async (_name, body) => {
      await http().patch('/api/v1/alerts/3').send(body).expect(400);
      expect(alerts.update).not.toHaveBeenCalled();
    });

    it.each(['0', 'abc', '-2', '1.5'])('400 con el id "%s"', async (id) => {
      await http().patch(`/api/v1/alerts/${id}`).send({ status: 'paused' }).expect(400);
    });

    it('404 si no existe y 409 si duplicaría otra activa', async () => {
      alerts.update.mockRejectedValueOnce(new NotFoundException('No existe la alerta 3'));
      await http().patch('/api/v1/alerts/3').send({ status: 'paused' }).expect(404);
      alerts.update.mockRejectedValueOnce(new ConflictException(DUPLICATE_ERROR));
      await http().patch('/api/v1/alerts/3').send({ status: 'active' }).expect(409);
    });
  });

  describe('DELETE /api/v1/alerts/:id', () => {
    it('204 sin cuerpo', async () => {
      const response = await http().delete('/api/v1/alerts/3').expect(204);
      expect(response.text).toBe('');
      expect(alerts.remove).toHaveBeenCalledWith(3);
    });

    it('400 con un id inválido y 404 si no existe', async () => {
      await http().delete('/api/v1/alerts/x').expect(400);
      alerts.remove.mockRejectedValue(new NotFoundException('No existe la alerta 3'));
      await http().delete('/api/v1/alerts/3').expect(404);
    });
  });

  it('"preview" no se confunde con un id: POST /alerts/preview nunca llama a crear', async () => {
    await http().post('/api/v1/alerts/preview').send(createBody()).expect(200);
    expect(alerts.create).not.toHaveBeenCalled();
    expect(alerts.preview).toHaveBeenCalledTimes(1);
  });
});
