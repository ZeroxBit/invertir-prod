import type { AlertCondition, Quote } from '@invertir/shared';
import { TECHNICAL_MAX_CANDLES } from '@invertir/shared';
import type { DailyClose } from '@invertir/alerts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { QuoteReaderService } from '../market-data/quote-reader.service';
import { AlertObserverService, type ObservedInstrument } from './alert-observer.service';
import type { AlertsRepository } from './alerts.repository';

/** 12:00 UTC del 1 de abril de 2026 (miércoles): 07:00 en UTC-5. */
const NOW = new Date('2026-04-01T12:00:00.000Z');
const AAPL: ObservedInstrument = { id: 1, symbol: 'AAPL', type: 'stock' };
const BTC: ObservedInstrument = { id: 2, symbol: 'BTC/USD', type: 'crypto' };

const quote = (symbol: string, price: number, overrides: Partial<Quote> = {}): Quote => ({
  symbol,
  price,
  change: 0,
  changePercent: 1.5,
  volume: 1,
  previousClose: price,
  dayHigh: price,
  dayLow: price,
  // 11:00 en Nueva York (EDT): dentro de la sesión del 1 de abril.
  updatedAt: '2026-04-01T15:00:00.000Z',
  ...overrides,
});

/** `count` cierres diarios consecutivos que acaban el 31 de marzo, todos a `close`. */
function flatCloses(count: number, close = 100): DailyClose[] {
  return Array.from({ length: count }, (_unused, i) => {
    const date = new Date(Date.UTC(2026, 2, 31 - (count - 1 - i)));
    return { date: date.toISOString().slice(0, 10), close };
  });
}

const price = (direction: 'above' | 'below', threshold: string): AlertCondition => ({
  kind: 'price',
  direction,
  threshold,
});

describe('AlertObserverService', () => {
  const readMany = vi.fn<QuoteReaderService['readMany']>();
  const findLastCloses = vi.fn<AlertsRepository['findLastCloses']>();
  let service: AlertObserverService;

  beforeEach(() => {
    readMany.mockReset();
    findLastCloses.mockReset().mockResolvedValue([]);
    service = new AlertObserverService(
      { readMany } as unknown as QuoteReaderService,
      { findLastCloses } as unknown as AlertsRepository,
      () => NOW,
    );
  });

  const givenQuote = (q: Quote | null) =>
    readMany.mockImplementation(() => Promise.resolve(new Map(q === null ? [] : [[q.symbol, q]])));

  describe('observe', () => {
    it('sin cotización: nada que observar y no se leen velas', async () => {
      givenQuote(null);
      await expect(service.observe(AAPL, price('above', '200'))).resolves.toEqual({
        observation: null,
        at: null,
        sessionDate: null,
      });
      expect(findLastCloses).not.toHaveBeenCalled();
    });

    it('precio y cambio %: usan la cotización y no leen velas', async () => {
      givenQuote(quote('AAPL', 190.5));

      const snapshot = await service.observe(AAPL, price('above', '200'));
      expect(snapshot).toEqual({
        observation: { value: 190.5, reference: null, met: false },
        at: '2026-04-01T15:00:00.000Z',
        sessionDate: '2026-04-01',
      });
      const change = await service.observe(AAPL, {
        kind: 'change_percent',
        direction: 'above',
        threshold: '1',
      });
      expect(change.observation).toEqual({ value: 1.5, reference: null, met: true });
      expect(findLastCloses).not.toHaveBeenCalled();
    });

    it('la fecha de la sesión sale de la hora de la cotización y del tipo de instrumento', async () => {
      // 02:00 UTC del 1 de abril son las 22:00 del 31 de marzo en Nueva York: sesión del 31.
      givenQuote(quote('AAPL', 100, { updatedAt: '2026-04-01T02:00:00.000Z' }));
      expect((await service.observe(AAPL, price('above', '1'))).sessionDate).toBe('2026-03-31');
      // La cripto cotiza 24 horas: la sesión es el día UTC.
      givenQuote(quote('BTC/USD', 90_000, { updatedAt: '2026-04-01T02:00:00.000Z' }));
      expect((await service.observe(BTC, price('above', '1'))).sessionDate).toBe('2026-04-01');
    });

    it('la media móvil lee los últimos N cierres guardados y compara con la media (cotización incluida)', async () => {
      givenQuote(quote('AAPL', 110));
      findLastCloses.mockResolvedValue(flatCloses(20, 100));

      const { observation } = await service.observe(AAPL, {
        kind: 'sma',
        direction: 'above',
        period: 20,
      });

      expect(findLastCloses).toHaveBeenCalledWith(1, 20);
      // 19 cierres de 100 y la vela de hoy a 110 (los 20 últimos): media 100,5.
      expect(observation?.value).toBe(110);
      expect(observation?.reference).toBeCloseTo(100.5, 10);
      expect(observation?.met).toBe(true);
    });

    it('el RSI lee TECHNICAL_MAX_CANDLES cierres', async () => {
      givenQuote(quote('AAPL', 100));
      findLastCloses.mockResolvedValue(flatCloses(40, 100));

      await service.observe(AAPL, { kind: 'rsi', direction: 'below', threshold: '30' });

      expect(findLastCloses).toHaveBeenCalledWith(1, TECHNICAL_MAX_CANDLES);
    });

    it('sin cierres suficientes para la media o el RSI: sin observación, pero con la hora de la cotización', async () => {
      givenQuote(quote('AAPL', 110));
      findLastCloses.mockResolvedValue(flatCloses(5, 100));

      const sma = await service.observe(AAPL, { kind: 'sma', direction: 'above', period: 50 });
      expect(sma).toEqual({
        observation: null,
        at: '2026-04-01T15:00:00.000Z',
        sessionDate: '2026-04-01',
      });
      const rsi = await service.observe(AAPL, { kind: 'rsi', direction: 'above', threshold: '70' });
      expect(rsi.observation).toBeNull();
    });

    it('si la lectura de la cotización o de las velas falla, el error llega a quien llama', async () => {
      readMany.mockRejectedValue(new Error('base caída'));
      await expect(service.observe(AAPL, price('above', '1'))).rejects.toThrow('base caída');
      givenQuote(quote('AAPL', 110));
      findLastCloses.mockRejectedValue(new Error('velas caídas'));
      await expect(
        service.observe(AAPL, { kind: 'sma', direction: 'above', period: 20 }),
      ).rejects.toThrow('velas caídas');
    });
  });

  describe('preview', () => {
    it('precio: valor, umbral como referencia, si se cumple y la hora', async () => {
      givenQuote(quote('AAPL', 190.5));
      await expect(service.preview(AAPL, price('above', '200'))).resolves.toEqual({
        value: 190.5,
        reference: 200,
        met: false,
        at: '2026-04-01T15:00:00.000Z',
      });
    });

    it('el umbral del cambio % lleva su signo', async () => {
      givenQuote(quote('AAPL', 100));
      expect(
        await service.preview(AAPL, {
          kind: 'change_percent',
          direction: 'below',
          threshold: '-3',
        }),
      ).toMatchObject({ reference: -3, met: false, value: 1.5 });
    });

    it('media móvil: la referencia es el valor de la media', async () => {
      givenQuote(quote('AAPL', 90));
      findLastCloses.mockResolvedValue(flatCloses(20, 100));
      const preview = await service.preview(AAPL, { kind: 'sma', direction: 'below', period: 20 });
      expect(preview.value).toBe(90);
      expect(preview.reference).toBeCloseTo(99.5, 10);
      expect(preview.met).toBe(true);
    });

    it('sin cotización: valor y "se cumple" nulos, pero el umbral sigue ahí (no en las medias)', async () => {
      givenQuote(null);
      await expect(service.preview(AAPL, price('above', '200'))).resolves.toEqual({
        value: null,
        reference: 200,
        met: null,
        at: null,
      });
      await expect(
        service.preview(AAPL, { kind: 'sma', direction: 'above', period: 20 }),
      ).resolves.toEqual({ value: null, reference: null, met: null, at: null });
    });
  });

  describe('startFrom (armado inicial)', () => {
    it('la condición no se cumple: armada, con lo observado y la hora de la cotización', async () => {
      givenQuote(quote('AAPL', 190.5));
      const condition = price('above', '200');
      const snapshot = await service.observe(AAPL, condition);

      expect(service.startFrom(snapshot, condition)).toEqual({
        armed: true,
        armedAfterSession: null,
        lastValue: 190.5,
        lastEvaluatedAt: new Date('2026-04-01T15:00:00.000Z'),
      });
    });

    it('lastEvaluatedAt es la hora de la cotización y no la del reloj, con la misma hora que da la vista previa', async () => {
      // La cotización es anterior al reloj (12:00 UTC): con la hora del reloj el worker la descartaría.
      givenQuote(quote('AAPL', 190.5, { updatedAt: '2026-04-01T09:30:00.000Z' }));
      const condition = price('above', '200');
      const snapshot = await service.observe(AAPL, condition);
      const preview = await service.preview(AAPL, condition);

      const start = service.startFrom(snapshot, condition);

      expect(start.lastEvaluatedAt).toEqual(new Date('2026-04-01T09:30:00.000Z'));
      expect(start.lastEvaluatedAt?.toISOString()).toBe(preview.at);
      expect(start.lastEvaluatedAt).not.toEqual(NOW);
    });

    it('con la cotización en el futuro del reloj, también se guarda la hora de la cotización', async () => {
      givenQuote(quote('AAPL', 190.5, { updatedAt: '2026-04-01T18:00:00.000Z' }));
      const condition = price('above', '200');
      const snapshot = await service.observe(AAPL, condition);

      expect(service.startFrom(snapshot, condition).lastEvaluatedAt).toEqual(
        new Date('2026-04-01T18:00:00.000Z'),
      );
    });

    it('la condición ya se cumple: en espera, con la hora de la cotización', async () => {
      givenQuote(quote('AAPL', 210));
      const condition = price('above', '200');
      const snapshot = await service.observe(AAPL, condition);

      expect(service.startFrom(snapshot, condition)).toMatchObject({
        armed: false,
        armedAfterSession: null,
        lastValue: 210,
        lastEvaluatedAt: new Date('2026-04-01T15:00:00.000Z'),
      });
    });

    it('cambio % ya cumplido: en espera hasta una sesión posterior a la de la cotización', async () => {
      givenQuote(quote('AAPL', 100));
      const condition: AlertCondition = {
        kind: 'change_percent',
        direction: 'above',
        threshold: '1',
      };
      const snapshot = await service.observe(AAPL, condition);

      expect(service.startFrom(snapshot, condition)).toMatchObject({
        armed: false,
        armedAfterSession: '2026-04-01',
        lastEvaluatedAt: new Date('2026-04-01T15:00:00.000Z'),
      });
    });

    it('sin observación: armada y sin valor ni hora de evaluación', async () => {
      givenQuote(null);
      const condition = price('above', '200');
      const snapshot = await service.observe(AAPL, condition);
      expect(service.startFrom(snapshot, condition)).toEqual({
        armed: true,
        armedAfterSession: null,
        lastValue: null,
        lastEvaluatedAt: null,
      });
    });

    it('con cotización pero sin cierres suficientes (no hay observación): ni valor ni hora, siempre juntos', async () => {
      givenQuote(quote('AAPL', 110));
      findLastCloses.mockResolvedValue(flatCloses(5, 100));
      const condition: AlertCondition = { kind: 'sma', direction: 'above', period: 50 };
      const snapshot = await service.observe(AAPL, condition);
      expect(snapshot.at).toBe('2026-04-01T15:00:00.000Z');

      expect(service.startFrom(snapshot, condition)).toEqual({
        armed: true,
        armedAfterSession: null,
        lastValue: null,
        lastEvaluatedAt: null,
      });
    });
  });
});
