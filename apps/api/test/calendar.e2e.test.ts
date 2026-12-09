import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { ApiErrorBody, EarningsCalendarResponse } from '@invertir/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { RANGE_REVERSED_ERROR, RANGE_TOO_LONG_ERROR } from '../src/calendar/calendar-range';
import { CalendarRepository } from '../src/calendar/calendar.repository';
import { CLOCK } from '../src/common/clock';
import { useTimeZone } from '../src/common/time-zone.test-utils';
import { MySymbolsService } from '../src/my-symbols/my-symbols.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { withFakeRedis } from './helpers/fake-redis';

/** Pruebas HTTP del calendario con el repositorio y Redis simulados (sin BD ni Redis reales). */

useTimeZone('America/Bogota');

/** Miércoles 9 de diciembre de 2026, 07:00 en Bogotá. */
const NOW = new Date('2026-12-09T12:00:00.000Z');

const DATE_ERROR = (property: string) =>
  `${property} debe ser una fecha real con formato AAAA-MM-DD, por ejemplo 2026-03-02`;

const SYMBOL_ERROR =
  'symbol no es válido: usa de 1 a 20 caracteres (letras, números, ".", "/" y "-"), por ejemplo AAPL, BRK.B o CSPX.L';

describe('Calendario de resultados (HTTP, repositorio y Redis simulados)', () => {
  let app: INestApplication;
  const repository = {
    rows: vi.fn<CalendarRepository['rows']>(),
    sync: vi.fn<CalendarRepository['sync']>(),
  };
  const mySymbols = { symbols: vi.fn<MySymbolsService['symbols']>() };
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    const moduleRef = await withFakeRedis(
      Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(PrismaService)
        .useValue({ isHealthy: vi.fn() })
        .overrideProvider(CLOCK)
        .useValue(() => NOW)
        .overrideProvider(CalendarRepository)
        .useValue(repository)
        .overrideProvider(MySymbolsService)
        .useValue(mySymbols),
    ).compile();
    app = moduleRef.createNestApplication();
    configureApp(app, { corsOrigin: 'http://localhost:3200' });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    repository.rows.mockReset().mockResolvedValue([
      {
        symbol: 'AAPL',
        date: '2026-12-10',
        hour: 'amc',
        fiscalYear: 2026,
        fiscalQuarter: 4,
        epsEstimate: 1.62,
        epsActual: null,
        revenueEstimate: 124_000_000_000,
        revenueActual: null,
        name: 'Apple Inc.',
        type: 'stock',
      },
    ]);
    repository.sync.mockReset().mockResolvedValue({
      status: 'ready',
      message: null,
      fetchedAt: new Date('2026-12-09T11:00:00.000Z'),
      coveredFrom: new Date('2026-11-18T00:00:00.000Z'),
      coveredTo: new Date('2027-03-10T00:00:00.000Z'),
    });
    mySymbols.symbols.mockReset().mockResolvedValue(new Set(['AAPL']));
  });

  describe('GET /api/v1/calendar/earnings', () => {
    it('200 con el contrato completo y Cache-Control no-store', async () => {
      const result = await http().get('/api/v1/calendar/earnings').expect(200);

      expect(result.headers['cache-control']).toBe('no-store');
      expect(result.body as EarningsCalendarResponse).toEqual({
        from: '2026-12-07',
        to: '2026-12-13',
        items: [
          {
            symbol: 'AAPL',
            date: '2026-12-10',
            hour: 'amc',
            fiscalYear: 2026,
            fiscalQuarter: 4,
            epsEstimate: 1.62,
            epsActual: null,
            revenueEstimate: 124_000_000_000,
            revenueActual: null,
            instrument: { name: 'Apple Inc.', type: 'stock' },
            mine: true,
          },
        ],
        coverage: { from: '2026-11-18', to: '2027-03-10' },
        state: {
          status: 'ready',
          message: null,
          updatedAt: '2026-12-09T11:00:00.000Z',
          refreshing: false,
        },
      });
    });

    it('sin parámetros pide la semana actual (de lunes a domingo)', async () => {
      await http().get('/api/v1/calendar/earnings').expect(200);
      expect(repository.rows).toHaveBeenCalledWith('2026-12-07', '2026-12-13', undefined);
    });

    it('from, to y symbol llegan al repositorio ya normalizados', async () => {
      await http().get('/api/v1/calendar/earnings?from=2026-12-01&to=2026-12-31&symbol=brk.b');
      expect(repository.rows).toHaveBeenCalledWith('2026-12-01', '2026-12-31', 'BRK.B');
    });

    it('una sola fecha: la otra es ±6 días', async () => {
      await http().get('/api/v1/calendar/earnings?from=2026-12-10').expect(200);
      expect(repository.rows).toHaveBeenLastCalledWith('2026-12-10', '2026-12-16', undefined);
      await http().get('/api/v1/calendar/earnings?to=2026-12-10').expect(200);
      expect(repository.rows).toHaveBeenLastCalledWith('2026-12-04', '2026-12-10', undefined);
    });

    it('sin estado guardado: pending y cobertura nula', async () => {
      repository.sync.mockResolvedValue(null);
      repository.rows.mockResolvedValue([]);

      const result = await http().get('/api/v1/calendar/earnings').expect(200);

      expect(result.body).toMatchObject({
        items: [],
        coverage: { from: null, to: null },
        state: { status: 'pending', message: null, updatedAt: null, refreshing: false },
      });
      // Sin filas no hace falta saber cuáles son mis valores.
      expect(mySymbols.symbols).not.toHaveBeenCalled();
    });

    it('un símbolo que no está en el catálogo no es un 404', async () => {
      repository.rows.mockResolvedValue([]);
      const result = await http().get('/api/v1/calendar/earnings?symbol=NOEXISTE').expect(200);
      expect((result.body as EarningsCalendarResponse).items).toEqual([]);
    });

    it.each([
      ['from=2026-02-30', DATE_ERROR('from')],
      ['to=2025-02-29', DATE_ERROR('to')],
      ['from=ayer', DATE_ERROR('from')],
      ['from=2026-12-07T00:00:00Z', DATE_ERROR('from')],
      ['from=2026-12-08&to=2026-12-07', 'to no puede ser anterior a from'],
      ['from=2026-12-01&to=2027-01-01', RANGE_TOO_LONG_ERROR],
      ['symbol=A%20B%3B', SYMBOL_ERROR],
      ['symbol=', SYMBOL_ERROR],
      ['limit=5', 'El parámetro "limit" no es válido para este endpoint'],
    ])('400 con %s, con el mensaje en español', async (query, message) => {
      const result = await http().get(`/api/v1/calendar/earnings?${query}`).expect(400);

      expect((result.body as ApiErrorBody).message).toContain(message);
      expect(result.headers['cache-control']).toBeUndefined();
      expect(repository.rows).not.toHaveBeenCalled();
    });

    it('el rango con symbol puede ser más largo que sin él', async () => {
      await http()
        .get('/api/v1/calendar/earnings?from=2026-12-01&to=2027-01-01&symbol=AAPL')
        .expect(200);
      const tooLong = await http()
        .get('/api/v1/calendar/earnings?from=2026-12-01&to=2027-04-01&symbol=AAPL')
        .expect(400);
      expect((tooLong.body as ApiErrorBody).message).toBe(
        'El rango de un símbolo no puede pasar de 113 días contando from y to',
      );
    });

    it('to anterior a from con symbol sigue siendo 400', async () => {
      const result = await http()
        .get('/api/v1/calendar/earnings?from=2026-12-08&to=2026-12-07&symbol=AAPL')
        .expect(400);
      expect((result.body as ApiErrorBody).message).toContain(RANGE_REVERSED_ERROR);
    });

    it('si la base de datos no está disponible, 503 en español', async () => {
      const { Prisma } = await import('@prisma/client');
      repository.rows.mockRejectedValue(
        new Prisma.PrismaClientInitializationError('no hay conexión', '6.0.0'),
      );

      const result = await http().get('/api/v1/calendar/earnings').expect(503);

      expect((result.body as ApiErrorBody).message).toBe('La base de datos no está disponible');
    });
  });
});
