import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { MAX_ALERTS, type AlertCondition, type InstrumentType } from '@invertir/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { MarketDataKindService } from '../market-data/market-data-kind.service';
import type { QuoteIntervalService } from '../market-data/quote-interval.service';
import type { TrackingRedisService } from '../tracking/tracking-redis.service';
import type { AlertObserverService, AlertSnapshot } from './alert-observer.service';
import type { LockedAlerts, AlertsRepository } from './alerts.repository';
import {
  AlertsService,
  CHANGED_MEANWHILE_ERROR,
  DUPLICATE_ERROR,
  INACTIVE_ERROR,
  LIMIT_REACHED_ERROR,
  NOT_ALERTABLE_ERROR,
  noAlert,
} from './alerts.service';
import type { AlertRecord, AlertableInstrument } from './alerts.types';
import type { NewAlertData } from './alert-input';

const above200: AlertCondition = { kind: 'price', direction: 'above', threshold: '200' };
const below100: AlertCondition = { kind: 'price', direction: 'below', threshold: '100' };

const instrument = (overrides: Partial<AlertableInstrument> = {}): AlertableInstrument => ({
  id: 1,
  symbol: 'AAPL',
  name: 'Apple Inc.',
  exchange: 'NASDAQ',
  micCode: 'XNGS',
  type: 'stock',
  currency: 'USD',
  isActive: true,
  ...overrides,
});

const record = (overrides: Partial<AlertRecord> = {}): AlertRecord => ({
  id: 5,
  kind: 'price',
  direction: 'above',
  threshold: new Prisma.Decimal('200'),
  period: null,
  status: 'active',
  armed: true,
  armedAfterSession: null,
  note: null,
  lastValue: null,
  lastEvaluatedAt: null,
  triggeredAt: null,
  triggeredValue: null,
  createdAt: new Date('2026-03-01T10:00:00.000Z'),
  instrument: instrument(),
  ...overrides,
});

/** Hora de la cotización observada: es lo que se guarda en `lastEvaluatedAt` (no la hora del reloj). */
const QUOTED_AT = new Date('2026-04-01T09:30:00.000Z');
/** Lo que ve `observe` de una alerta con cotización: valor 250 de la cotización de las 09:30 UTC. */
const SNAPSHOT: AlertSnapshot = {
  observation: { value: 250, reference: null, met: true },
  at: QUOTED_AT.toISOString(),
  sessionDate: '2026-04-01',
};
const START = { armed: false, armedAfterSession: null, lastValue: 250, lastEvaluatedAt: QUOTED_AT };

describe('AlertsService', () => {
  const findInstrument = vi.fn<AlertsRepository['findInstrument']>();
  const repoList = vi.fn<AlertsRepository['list']>();
  const findById = vi.fn<AlertsRepository['findById']>();
  const locked = vi.fn();
  const alerts = {
    find: vi.fn<LockedAlerts['find']>(),
    count: vi.fn<LockedAlerts['count']>(),
    hasActiveDuplicate: vi.fn<LockedAlerts['hasActiveDuplicate']>(),
    create: vi.fn<LockedAlerts['create']>(),
    update: vi.fn<LockedAlerts['update']>(),
    remove: vi.fn<LockedAlerts['remove']>(),
  };
  const observe = vi.fn<AlertObserverService['observe']>();
  const startFrom = vi.fn<AlertObserverService['startFrom']>();
  const preview = vi.fn<AlertObserverService['preview']>();
  const publish = vi.fn<TrackingRedisService['publish']>();
  const readKind = vi.fn<MarketDataKindService['read']>();
  const readInterval = vi.fn<QuoteIntervalService['read']>();
  /** Orden en el que ocurrió cada cosa (para comprobar que se observa ANTES del lock). */
  let events: string[];
  let service: AlertsService;

  beforeEach(() => {
    events = [];
    for (const mock of [
      findInstrument,
      repoList,
      findById,
      locked,
      observe,
      startFrom,
      preview,
      publish,
      readKind,
      readInterval,
      ...Object.values(alerts),
    ]) {
      mock.mockReset();
    }
    findInstrument.mockResolvedValue(instrument());
    repoList.mockResolvedValue([]);
    locked.mockImplementation(async (work: (a: LockedAlerts) => Promise<unknown>) => {
      events.push('lock');
      return work(alerts as unknown as LockedAlerts);
    });
    alerts.count.mockResolvedValue(0);
    alerts.hasActiveDuplicate.mockResolvedValue(false);
    alerts.create.mockImplementation((insert) =>
      Promise.resolve(record({ id: 9, armed: insert.armed, lastValue: insert.lastValue })),
    );
    alerts.update.mockImplementation((id, patch) =>
      Promise.resolve(record({ id, status: patch.status ?? 'active' })),
    );
    observe.mockImplementation(() => {
      events.push('observe');
      return Promise.resolve(SNAPSHOT);
    });
    startFrom.mockReturnValue(START);
    publish.mockResolvedValue(true);
    readKind.mockResolvedValue('mock');
    readInterval.mockResolvedValue(30);
    service = new AlertsService(
      { findInstrument, list: repoList, findById, locked } as unknown as AlertsRepository,
      { observe, startFrom, preview } as unknown as AlertObserverService,
      { publish } as unknown as TrackingRedisService,
      { read: readKind } as unknown as MarketDataKindService,
      { read: readInterval } as unknown as QuoteIntervalService,
    );
  });

  describe('list', () => {
    it('ordena (disparadas, activas, pausadas) y añade el máximo, el intervalo y el tipo de datos', async () => {
      repoList.mockResolvedValue([
        record({ id: 1, status: 'paused' }),
        record({ id: 2, status: 'active' }),
        record({ id: 3, status: 'triggered', triggeredAt: new Date('2026-03-30T10:00:00Z') }),
      ]);

      const response = await service.list('AAPL');

      expect(repoList).toHaveBeenCalledWith('AAPL');
      expect(response.items.map((item) => item.id)).toEqual([3, 2, 1]);
      expect(response).toMatchObject({
        max: MAX_ALERTS,
        quoteIntervalSeconds: 30,
        marketDataKind: 'mock',
      });
    });

    it('sin símbolo pide todas', async () => {
      await service.list();
      expect(repoList).toHaveBeenCalledWith(undefined);
    });
  });

  describe('create', () => {
    const data = (overrides: Partial<NewAlertData> = {}): NewAlertData => ({
      symbol: 'AAPL',
      condition: above200,
      note: null,
      ...overrides,
    });

    it('observa ANTES de tomar el lock y guarda el armado y lo observado', async () => {
      const created = await service.create(data({ note: 'objetivo' }));

      expect(events).toEqual(['observe', 'lock']);
      expect(observe).toHaveBeenCalledWith(instrument(), above200);
      expect(startFrom).toHaveBeenCalledWith(SNAPSHOT, above200);
      expect(alerts.create).toHaveBeenCalledWith({
        instrumentId: 1,
        kind: 'price',
        direction: 'above',
        threshold: '200',
        period: null,
        armed: false,
        armedAfterSession: null,
        note: 'objetivo',
        lastValue: 250,
        // La hora de la cotización observada, no la del reloj.
        lastEvaluatedAt: QUOTED_AT,
      });
      expect(created).toMatchObject({ id: 9, armed: false, lastValue: 250 });
      expect(publish).toHaveBeenCalledWith('alerts');
    });

    it('sin cotización que observar: se guarda sin valor ni hora, siempre juntos', async () => {
      const empty: AlertSnapshot = { observation: null, at: null, sessionDate: null };
      observe.mockResolvedValue(empty);
      startFrom.mockReturnValue({
        armed: true,
        armedAfterSession: null,
        lastValue: null,
        lastEvaluatedAt: null,
      });

      await service.create(data());

      expect(startFrom).toHaveBeenCalledWith(empty, above200);
      expect(alerts.create).toHaveBeenCalledWith(
        expect.objectContaining({ armed: true, lastValue: null, lastEvaluatedAt: null }),
      );
    });

    it('la media móvil se guarda sin umbral y el RSI con periodo 14', async () => {
      await service.create(data({ condition: { kind: 'sma', direction: 'below', period: 50 } }));
      expect(alerts.create).toHaveBeenLastCalledWith(
        expect.objectContaining({ kind: 'sma', threshold: null, period: 50 }),
      );
      await service.create(
        data({ condition: { kind: 'rsi', direction: 'below', threshold: '30' } }),
      );
      expect(alerts.create).toHaveBeenLastCalledWith(
        expect.objectContaining({ kind: 'rsi', threshold: '30', period: 14 }),
      );
    });

    it('instrumento inexistente: 404; no apto: 400; dado de baja: 400. Nada se observa ni se guarda', async () => {
      findInstrument.mockResolvedValue(null);
      await expect(service.create(data({ symbol: 'NOEXISTE' }))).rejects.toThrow(NotFoundException);

      for (const type of ['index', 'commodity', 'bond'] as InstrumentType[]) {
        findInstrument.mockResolvedValue(instrument({ type }));
        await expect(service.create(data())).rejects.toThrow(NOT_ALERTABLE_ERROR);
      }
      findInstrument.mockResolvedValue(instrument({ isActive: false }));
      await expect(service.create(data())).rejects.toThrow(BadRequestException);
      await expect(service.create(data())).rejects.toThrow(INACTIVE_ERROR);

      expect(observe).not.toHaveBeenCalled();
      expect(locked).not.toHaveBeenCalled();
      expect(publish).not.toHaveBeenCalled();
    });

    it.each(['stock', 'etf', 'forex', 'crypto'] as InstrumentType[])(
      'un instrumento de tipo %s es apto',
      async (type) => {
        findInstrument.mockResolvedValue(instrument({ type }));
        await expect(service.create(data())).resolves.toBeDefined();
      },
    );

    it(`con ${MAX_ALERTS} alertas: 409 y no se guarda ni se avisa`, async () => {
      alerts.count.mockResolvedValue(MAX_ALERTS);
      await expect(service.create(data())).rejects.toThrow(ConflictException);
      await expect(service.create(data())).rejects.toThrow(LIMIT_REACHED_ERROR);
      expect(alerts.create).not.toHaveBeenCalled();
      expect(publish).not.toHaveBeenCalled();
    });

    it('con una menos del máximo sale bien', async () => {
      alerts.count.mockResolvedValue(MAX_ALERTS - 1);
      await expect(service.create(data())).resolves.toBeDefined();
    });

    it('una activa igual del mismo instrumento: 409', async () => {
      alerts.hasActiveDuplicate.mockResolvedValue(true);
      await expect(service.create(data())).rejects.toThrow(DUPLICATE_ERROR);
      expect(alerts.hasActiveDuplicate).toHaveBeenCalledWith(1, {
        kind: 'price',
        direction: 'above',
        threshold: '200',
        period: null,
      });
      expect(alerts.create).not.toHaveBeenCalled();
    });

    it('si el aviso al worker falla, la alerta ya guardada se devuelve igual', async () => {
      publish.mockResolvedValue(false);
      await expect(service.create(data())).resolves.toMatchObject({ id: 9 });
    });
  });

  describe('update', () => {
    it('una alerta que no existe: 404 sin observar ni abrir el lock', async () => {
      findById.mockResolvedValue(null);
      await expect(service.update(5, { status: 'paused' })).rejects.toThrow(noAlert(5));
      expect(observe).not.toHaveBeenCalled();
      expect(locked).not.toHaveBeenCalled();
    });

    it('si desaparece entre leerla y el lock: 404', async () => {
      findById.mockResolvedValue(record());
      alerts.find.mockResolvedValue(null);
      await expect(service.update(5, { status: 'paused' })).rejects.toThrow(NotFoundException);
      expect(publish).not.toHaveBeenCalled();
    });

    describe('pausar y cambiar la nota (no reevalúan)', () => {
      beforeEach(() => {
        findById.mockResolvedValue(record());
        alerts.find.mockResolvedValue(record());
      });

      it('pausar: solo cambia el estado, sin observar', async () => {
        await service.update(5, { status: 'paused' });
        expect(observe).not.toHaveBeenCalled();
        expect(alerts.update).toHaveBeenCalledWith(5, { status: 'paused' });
        expect(publish).toHaveBeenCalledWith('alerts');
      });

      it('solo la nota: no toca el estado ni el armado', async () => {
        await service.update(5, { note: 'nueva' });
        expect(alerts.update).toHaveBeenCalledWith(5, { status: 'active', note: 'nueva' });
      });

      it('borrar la nota con null', async () => {
        await service.update(5, { note: null });
        expect(alerts.update).toHaveBeenCalledWith(5, { status: 'active', note: null });
      });

      it('pedir "active" en una activa no la reevalúa', async () => {
        await service.update(5, { status: 'active' });
        expect(observe).not.toHaveBeenCalled();
        expect(alerts.update).toHaveBeenCalledWith(5, { status: 'active' });
      });
    });

    describe('reactivar', () => {
      it.each(['paused', 'triggered'] as const)(
        'una %s: se observa antes del lock, se limpia el disparo y se guarda el armado nuevo',
        async (status) => {
          const stored = record({
            status,
            armed: true,
            triggeredAt: new Date('2026-03-30T10:00:00Z'),
            triggeredValue: 201,
          });
          findById.mockResolvedValue(stored);
          alerts.find.mockResolvedValue(stored);

          await service.update(5, { status: 'active' });

          expect(events).toEqual(['observe', 'lock']);
          expect(observe).toHaveBeenCalledWith(stored.instrument, above200);
          expect(startFrom).toHaveBeenCalledWith(SNAPSHOT, above200);
          expect(alerts.update).toHaveBeenCalledWith(5, {
            status: 'active',
            armed: false,
            armedAfterSession: null,
            lastValue: 250,
            // La hora de la cotización observada, no la del reloj.
            lastEvaluatedAt: QUOTED_AT,
            triggeredAt: null,
            triggeredValue: null,
          });
          expect(publish).toHaveBeenCalledWith('alerts');
        },
      );

      it('si ya hay otra activa igual: 409 y no se cambia nada', async () => {
        const stored = record({ status: 'paused' });
        findById.mockResolvedValue(stored);
        alerts.find.mockResolvedValue(stored);
        alerts.hasActiveDuplicate.mockResolvedValue(true);

        await expect(service.update(5, { status: 'active' })).rejects.toThrow(DUPLICATE_ERROR);

        // Excluye a la propia alerta de la búsqueda.
        expect(alerts.hasActiveDuplicate).toHaveBeenCalledWith(
          1,
          { kind: 'price', direction: 'above', threshold: '200', period: null },
          5,
        );
        expect(alerts.update).not.toHaveBeenCalled();
        expect(publish).not.toHaveBeenCalled();
      });
    });

    describe('cambiar la condición', () => {
      it('de una activa: la reevalúa (observa con la condición NUEVA) y comprueba duplicados', async () => {
        const stored = record();
        findById.mockResolvedValue(stored);
        alerts.find.mockResolvedValue(stored);

        await service.update(5, { condition: below100 });

        expect(observe).toHaveBeenCalledWith(stored.instrument, below100);
        expect(startFrom).toHaveBeenCalledWith(SNAPSHOT, below100);
        expect(alerts.hasActiveDuplicate).toHaveBeenCalledWith(
          1,
          { kind: 'price', direction: 'below', threshold: '100', period: null },
          5,
        );
        expect(alerts.update).toHaveBeenCalledWith(5, {
          status: 'active',
          kind: 'price',
          direction: 'below',
          threshold: '100',
          period: null,
          armed: false,
          armedAfterSession: null,
          lastValue: 250,
          // La hora de la cotización observada, no la del reloj.
          lastEvaluatedAt: QUOTED_AT,
          triggeredAt: null,
          triggeredValue: null,
        });
      });

      it('de una disparada: la reactiva y limpia el disparo', async () => {
        const stored = record({
          status: 'triggered',
          triggeredAt: new Date(),
          triggeredValue: 201,
        });
        findById.mockResolvedValue(stored);
        alerts.find.mockResolvedValue(stored);

        await service.update(5, { condition: below100 });

        expect(alerts.update).toHaveBeenCalledWith(
          5,
          expect.objectContaining({ status: 'active', triggeredAt: null, triggeredValue: null }),
        );
      });

      it('de una pausada: sigue pausada, sin observar, armada de cero y sin comprobar duplicados', async () => {
        const stored = record({ status: 'paused', armed: false, lastValue: 3 });
        findById.mockResolvedValue(stored);
        alerts.find.mockResolvedValue(stored);

        await service.update(5, { condition: below100 });

        expect(observe).not.toHaveBeenCalled();
        expect(alerts.hasActiveDuplicate).not.toHaveBeenCalled();
        expect(alerts.update).toHaveBeenCalledWith(5, {
          status: 'paused',
          kind: 'price',
          direction: 'below',
          threshold: '100',
          period: null,
          armed: true,
          armedAfterSession: null,
          lastValue: null,
          lastEvaluatedAt: null,
        });
      });

      it('a una media móvil: periodo y sin umbral', async () => {
        const stored = record();
        findById.mockResolvedValue(stored);
        alerts.find.mockResolvedValue(stored);
        await service.update(5, { condition: { kind: 'sma', direction: 'above', period: 100 } });
        expect(alerts.update).toHaveBeenCalledWith(
          5,
          expect.objectContaining({ kind: 'sma', threshold: null, period: 100 }),
        );
      });
    });

    describe('si la alerta cambia mientras se observa (peticiones simultáneas)', () => {
      it('otra petición ya la reactivó: el resultado pedido ya se cumple, sin reevaluar de nuevo', async () => {
        findById.mockResolvedValue(record({ status: 'paused' }));
        alerts.find.mockResolvedValue(record({ status: 'active', armed: false, lastValue: 250 }));

        await expect(service.update(5, { status: 'active' })).resolves.toBeDefined();

        // No se pisa el armado que dejó la otra petición.
        expect(alerts.update).toHaveBeenCalledWith(5, { status: 'active' });
      });

      it('otra petición la pausó: reactivarla ahora exige observar de nuevo: 409 y no se guarda nada', async () => {
        findById.mockResolvedValue(record({ status: 'active' }));
        alerts.find.mockResolvedValue(record({ status: 'paused' }));

        await expect(service.update(5, { status: 'active' })).rejects.toThrow(
          CHANGED_MEANWHILE_ERROR,
        );
        expect(alerts.update).not.toHaveBeenCalled();
        expect(publish).not.toHaveBeenCalled();
      });

      it('otra petición cambió su condición: lo observado ya no vale (409), pero una nota sí se guarda', async () => {
        findById.mockResolvedValue(record({ status: 'paused' }));
        alerts.find.mockResolvedValue(
          record({ status: 'paused', threshold: new Prisma.Decimal('300') }),
        );

        await expect(service.update(5, { status: 'active' })).rejects.toThrow(ConflictException);
        await expect(service.update(5, { note: 'x' })).resolves.toBeDefined();
      });

      it('el worker la disparó mientras se editaba la nota: no se pisa el estado "disparada"', async () => {
        findById.mockResolvedValue(record({ status: 'active' }));
        alerts.find.mockResolvedValue(record({ status: 'triggered' }));

        await service.update(5, { note: 'x' });

        expect(alerts.update).toHaveBeenCalledWith(5, { status: 'triggered', note: 'x' });
      });
    });
  });

  describe('remove', () => {
    it('borra dentro del lock y avisa al worker', async () => {
      alerts.find.mockResolvedValue(record());
      await expect(service.remove(5)).resolves.toBeUndefined();
      expect(alerts.remove).toHaveBeenCalledWith(5);
      expect(publish).toHaveBeenCalledWith('alerts');
    });

    it('una que no existe: 404, sin borrar ni avisar', async () => {
      alerts.find.mockResolvedValue(null);
      await expect(service.remove(5)).rejects.toThrow(noAlert(5));
      expect(alerts.remove).not.toHaveBeenCalled();
      expect(publish).not.toHaveBeenCalled();
    });
  });

  describe('preview', () => {
    it('comprueba el instrumento y delega en el observador, sin tocar máximo ni duplicados', async () => {
      preview.mockResolvedValue({
        value: 190.5,
        reference: 200,
        met: false,
        at: '2026-04-01T15:00:00.000Z',
      });

      await expect(
        service.preview({ symbol: 'AAPL', condition: above200, note: null }),
      ).resolves.toEqual({
        value: 190.5,
        reference: 200,
        met: false,
        at: '2026-04-01T15:00:00.000Z',
      });

      expect(preview).toHaveBeenCalledWith(instrument(), above200);
      expect(locked).not.toHaveBeenCalled();
      expect(alerts.count).not.toHaveBeenCalled();
      expect(publish).not.toHaveBeenCalled();
    });

    it('instrumento inexistente, no apto o dado de baja: igual que al crear', async () => {
      findInstrument.mockResolvedValue(null);
      await expect(
        service.preview({ symbol: 'NOEXISTE', condition: above200, note: null }),
      ).rejects.toThrow(NotFoundException);
      findInstrument.mockResolvedValue(instrument({ type: 'index' }));
      await expect(
        service.preview({ symbol: 'AAPL', condition: above200, note: null }),
      ).rejects.toThrow(NOT_ALERTABLE_ERROR);
      findInstrument.mockResolvedValue(instrument({ isActive: false }));
      await expect(
        service.preview({ symbol: 'AAPL', condition: above200, note: null }),
      ).rejects.toThrow(INACTIVE_ERROR);
      expect(preview).not.toHaveBeenCalled();
    });
  });
});
