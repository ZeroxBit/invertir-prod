import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  SIGNAL_LABELS,
  TECHNICAL_TIMEFRAMES,
  type ApiErrorBody,
  type Candle,
  type Signal,
  type SignalTally,
  type TechnicalAnalysis,
  type TechnicalSummaryResponse,
} from '@invertir/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';
import { CLOCK } from '../../src/common/clock';
import { PrismaService } from '../../src/prisma/prisma.service';
import {
  FLAT_1D,
  NOW,
  PRVA_1D,
  PRVA_1M,
  PROVISIONAL_SESSION,
  TECH_1D,
  TECH_1M,
  assertTestDatabase,
  seedDatabase,
} from './seed';

const iso = (seconds: number): string => new Date(seconds * 1000).toISOString();
const last = <T>(items: readonly T[]): T => items[items.length - 1] as T;

/** SMA y EMA (semilla = SMA de los primeros `period`) escritas aparte, para comparar con la API. */
const smaOf = (values: readonly number[], period: number): number =>
  values.slice(-period).reduce((sum, value) => sum + value, 0) / period;
function emaOf(values: readonly number[], period: number): number {
  let ema = values.slice(0, period).reduce((sum, value) => sum + value, 0) / period;
  for (const value of values.slice(period)) ema += (2 / (period + 1)) * (value - ema);
  return ema;
}

/** El resumen que debe salir de unas señales, calculado aparte con las reglas del plan. */
function expectedTally(signals: readonly (Signal | null)[]): SignalTally {
  const buy = signals.filter((signal) => signal === 'buy' || signal === 'strong_buy').length;
  const sell = signals.filter((signal) => signal === 'sell' || signal === 'strong_sell').length;
  const neutral = signals.filter((signal) => signal === 'neutral').length;
  const valid = buy + sell + neutral;
  const score = valid === 0 ? 0 : (buy - sell) / valid;
  const signal: Signal =
    score >= 0.5
      ? 'strong_buy'
      : score >= 0.1
        ? 'buy'
        : score <= -0.5
          ? 'strong_sell'
          : score <= -0.1
            ? 'sell'
            : 'neutral';
  return { signal, score: Math.round(score * 1e4) / 1e4, buy, sell, neutral };
}

describe('Análisis técnico (integración: API real + PostgreSQL + TimescaleDB)', () => {
  let app: INestApplication;
  const get = (path: string) => request(app.getHttpServer()).get(path);
  const technical = async (symbol: string, interval?: string): Promise<TechnicalAnalysis> => {
    const query = interval ? `?interval=${interval}` : '';
    const response = await get(
      `/api/v1/instruments/${encodeURIComponent(symbol)}/technical${query}`,
    ).expect(200);
    return response.body as TechnicalAnalysis;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CLOCK)
      .useValue(() => NOW)
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app, { corsOrigin: 'http://localhost:3200' });
    await app.init();

    const prisma = app.get(PrismaService);
    await assertTestDatabase(prisma);
    await seedDatabase(prisma);
  });

  afterAll(async () => {
    await app.close();
  });

  describe('GET /instruments/:symbol/technical', () => {
    it('devuelve la forma de TechnicalAnalysis con la última vela diaria, 1d por defecto', async () => {
      const response = await get('/api/v1/instruments/TECH/technical').expect(200);

      expect(response.headers['cache-control']).toBe('public, max-age=30');
      const body = response.body as TechnicalAnalysis;
      const lastCandle = last(TECH_1D);
      expect(body).toMatchObject({
        symbol: 'TECH',
        interval: '1d',
        available: true,
        asOf: iso(lastCandle.time),
        price: lastCandle.close,
        candles: 300, // 322 velas guardadas, 300 como máximo
      });
      expect(Object.keys(body).sort()).toEqual(
        [
          'asOf',
          'available',
          'candles',
          'interval',
          'movingAverages',
          'oscillators',
          'pivots',
          'price',
          'summary',
          'symbol',
        ].sort(),
      );
    });

    it('las medias móviles: 5, 10, 20, 50, 100 y 200, con su SMA y su EMA', async () => {
      const body = await technical('TECH');

      expect(body.movingAverages.map((row) => row.period)).toEqual([5, 10, 20, 50, 100, 200]);
      for (const row of body.movingAverages) {
        expect(row.simple.value).not.toBeNull();
        expect(row.exponential.value).not.toBeNull();
        expect(['buy', 'sell', 'neutral']).toContain(row.simple.signal);
        expect(['buy', 'sell', 'neutral']).toContain(row.exponential.signal);
      }
    });

    it('los valores de las medias coinciden con un cálculo aparte sobre las 300 últimas velas', async () => {
      const body = await technical('TECH');
      const closes = TECH_1D.slice(-300).map((candle) => candle.close);
      const price = last(closes);

      for (const row of body.movingAverages) {
        expect(row.simple.value).toBeCloseTo(smaOf(closes, row.period), 5);
        expect(row.exponential.value).toBeCloseTo(emaOf(closes, row.period), 5);
        expect(row.simple.signal).toBe(
          price > (row.simple.value as number)
            ? 'buy'
            : price < (row.simple.value as number)
              ? 'sell'
              : 'neutral',
        );
        expect(row.exponential.signal).toBe(
          price > (row.exponential.value as number)
            ? 'buy'
            : price < (row.exponential.value as number)
              ? 'sell'
              : 'neutral',
        );
      }
    });

    it('los osciladores: las 11 filas de la tabla, con valores finitos y el ATR sin señal', async () => {
      const body = await technical('TECH');

      expect(body.oscillators.map((row) => row.id)).toEqual([
        'rsi',
        'stochastic',
        'stoch_rsi',
        'macd',
        'adx',
        'williams_r',
        'cci',
        'roc',
        'ultimate_oscillator',
        'bull_bear_power',
        'atr',
      ]);
      expect(body.oscillators.map((row) => row.name)).toEqual([
        'RSI(14)',
        'Estocástico(14,3,3)',
        'StochRSI(14,14,3,3)',
        'MACD(12,26,9)',
        'ADX(14)',
        'Williams %R(14)',
        'CCI(14)',
        'ROC(10)',
        'Ultimate Oscillator(7,14,28)',
        'Bull/Bear Power(13)',
        'ATR(14)',
      ]);
      for (const row of body.oscillators) {
        expect(Number.isFinite(row.value)).toBe(true);
      }
      expect(body.oscillators.find((row) => row.id === 'atr')?.signal).toBeNull();
      expect(body.oscillators.find((row) => row.id === 'atr')?.note).toMatch(
        /^Volatilidad (alta|baja)$/,
      );
    });

    it('el resumen es coherente con las filas: señales válidas, puntuación y señal global', async () => {
      const body = await technical('TECH');
      const averageSignals = body.movingAverages.flatMap((row) => [
        row.simple.signal,
        row.exponential.signal,
      ]);
      const oscillatorSignals = body.oscillators.map((row) => row.signal);

      expect(body.summary).toEqual({
        movingAverages: expectedTally(averageSignals),
        oscillators: expectedTally(oscillatorSignals),
        overall: expectedTally([...averageSignals, ...oscillatorSignals]),
      });
      expect(Object.keys(SIGNAL_LABELS)).toContain(body.summary?.overall.signal);
      // 12 medias + 10 osciladores con señal (el ATR no cuenta)
      const overall = body.summary?.overall;
      expect((overall?.buy ?? 0) + (overall?.sell ?? 0) + (overall?.neutral ?? 0)).toBe(22);
    });

    it('los pivotes salen de la PENÚLTIMA vela diaria, con los cinco métodos', async () => {
      const body = await technical('TECH');
      const { open, high, low, close } = TECH_1D[TECH_1D.length - 2] as Candle;
      const range = high - low;
      const classic = (high + low + close) / 3;
      const byMethod = Object.fromEntries(body.pivots.map((row) => [row.method, row]));

      expect(body.pivots.map((row) => [row.method, row.label])).toEqual([
        ['classic', 'Clásico'],
        ['fibonacci', 'Fibonacci'],
        ['camarilla', 'Camarilla'],
        ['woodie', 'Woodie'],
        ['demark', 'DeMark'],
      ]);
      expect(byMethod.classic).toMatchObject({});
      expect(byMethod.classic?.pivot).toBeCloseTo(classic, 5);
      expect(byMethod.classic?.r1).toBeCloseTo(2 * classic - low, 5);
      expect(byMethod.classic?.s1).toBeCloseTo(2 * classic - high, 5);
      expect(byMethod.classic?.r2).toBeCloseTo(classic + range, 5);
      expect(byMethod.classic?.s3).toBeCloseTo(low - 2 * (high - classic), 5);
      expect(byMethod.fibonacci?.r1).toBeCloseTo(classic + 0.382 * range, 5);
      expect(byMethod.fibonacci?.s2).toBeCloseTo(classic - 0.618 * range, 5);
      expect(byMethod.camarilla?.r3).toBeCloseTo(close + (range * 1.1) / 4, 5);
      expect(byMethod.camarilla?.s1).toBeCloseTo(close - (range * 1.1) / 12, 5);
      expect(byMethod.woodie?.pivot).toBeCloseTo((high + low + 2 * close) / 4, 5);
      const x =
        close < open
          ? high + 2 * low + close
          : close > open
            ? 2 * high + low + close
            : high + low + 2 * close;
      expect(byMethod.demark?.pivot).toBeCloseTo(x / 4, 5);
      expect(byMethod.demark?.r1).toBeCloseTo(x / 2 - low, 5);
      expect(byMethod.demark).not.toHaveProperty('r2');
      // La última vela (en curso) no interviene: los pivotes no coinciden con los de ella.
      const lastCandle = last(TECH_1D);
      expect(byMethod.classic?.pivot).not.toBeCloseTo(
        (lastCandle.high + lastCandle.low + lastCandle.close) / 3,
        5,
      );
    });

    it('incluye la vela diaria provisional del día en curso (y los pivotes usan la última cerrada)', async () => {
      const body = await technical('PRVA', '1d');

      expect(body.asOf).toBe(iso(PROVISIONAL_SESSION));
      expect(body.price).toBe(last(PRVA_1M).close); // cierre de la última vela de 1 minuto de la sesión
      expect(body.candles).toBe(PRVA_1D.length + 1);
      const closed = last(PRVA_1D);
      const classic = body.pivots.find((row) => row.method === 'classic');
      expect(classic?.pivot).toBeCloseTo((closed.high + closed.low + closed.close) / 3, 5);
    });

    it('una serie plana no genera ninguna señal de compra ni de venta', async () => {
      const body = await technical('FLAT');

      expect(body.candles).toBe(FLAT_1D.length);
      for (const row of body.movingAverages.filter((entry) => entry.period <= 100)) {
        expect(row.simple.value).toBeCloseTo(100.1, 6);
        expect(row.simple.signal).toBe('neutral');
        expect(row.exponential.signal).toBe('neutral');
      }
      for (const row of body.oscillators) {
        expect(row.signal === 'buy' || row.signal === 'sell').toBe(false);
      }
      expect(body.summary?.overall).toMatchObject({ signal: 'neutral', score: 0, buy: 0, sell: 0 });
      const rows = Object.fromEntries(body.oscillators.map((row) => [row.id, row.value]));
      expect(rows).toMatchObject({ rsi: 50, williams_r: -50, cci: 0, stochastic: 50 });
      // Con 123 velas la media de 200 no tiene datos: no cuenta.
      expect(body.movingAverages.at(-1)?.simple).toEqual({ value: null, signal: null });
    });

    it('con menos velas que el periodo, las medias largas quedan sin datos y no cuentan', async () => {
      const body = await technical('FLAT');
      const valid = body.movingAverages
        .flatMap((row) => [row.simple.signal, row.exponential.signal])
        .filter(Boolean);

      expect(valid).toHaveLength(10); // 5, 10, 20, 50 y 100 (SMA y EMA)
      expect(body.summary?.movingAverages.neutral).toBe(10);
    });

    describe('temporalidades', () => {
      it.each(TECHNICAL_TIMEFRAMES)('%s: hay análisis con velas', async (interval) => {
        const body = await technical('TECH', interval);

        expect(body).toMatchObject({ symbol: 'TECH', interval, available: true });
        expect(body.candles).toBeGreaterThan(0);
        expect(body.candles).toBeLessThanOrEqual(300);
        expect(body.summary).not.toBeNull();
      });

      it('1h: 28 velas (7 por sesión) y la última, la de las 20:30 UTC (la de media hora)', async () => {
        const body = await technical('TECH', '1h');

        expect(body.candles).toBe(28);
        expect(body.asOf).toBe('2026-03-05T20:30:00.000Z');
        expect(body.price).toBe(last(TECH_1M).close);
      });

      it('4h: 8 velas, la última anclada a las 13:30 de Nueva York (18:30 UTC)', async () => {
        const body = await technical('TECH', '4h');

        expect(body.candles).toBe(8);
        expect(body.asOf).toBe('2026-03-05T18:30:00.000Z');
      });

      it('5m: 312 velas guardadas, 300 como máximo', async () => {
        expect((await technical('TECH', '5m')).candles).toBe(300);
      });

      it('con pocas velas (4h: 8) solo la media de 5 tiene datos y los osciladores no', async () => {
        const body = await technical('TECH', '4h');

        expect(
          body.movingAverages.filter((row) => row.simple.signal !== null).map((row) => row.period),
        ).toEqual([5]);
        expect(body.oscillators.every((row) => row.signal === null)).toBe(true);
        expect(body.summary?.oscillators).toMatchObject({
          buy: 0,
          sell: 0,
          neutral: 0,
          signal: 'neutral',
        });
        const overall = body.summary?.overall;
        expect((overall?.buy ?? 0) + (overall?.sell ?? 0) + (overall?.neutral ?? 0)).toBe(2);
      });

      it('1w y 1M salen de las velas diarias', async () => {
        const weekly = await technical('TECH', '1w');
        const monthly = await technical('TECH', '1M');

        expect(weekly.asOf).toBe('2026-03-23T00:00:00.000Z'); // lunes de la última semana (27 de marzo)
        expect(monthly.asOf).toBe('2026-03-01T00:00:00.000Z');
        expect(monthly.candles).toBeLessThan(weekly.candles);
      });
    });

    describe('errores', () => {
      it('404 si el instrumento no existe', async () => {
        const response = await get('/api/v1/instruments/NOPE/technical').expect(404);

        expect(response.body).toEqual({
          statusCode: 404,
          error: 'Not Found',
          message: 'No existe el instrumento NOPE',
        });
        expect(response.headers['cache-control']).toBeUndefined();
      });

      it.each(['5m', '15m', '30m', '1h', '4h'])(
        '400 con el mismo mensaje que /candles si se pide %s de CSPX.L (solo velas diarias)',
        async (interval) => {
          const response = await get(
            `/api/v1/instruments/CSPX.L/technical?interval=${interval}`,
          ).expect(400);

          expect(response.body).toEqual({
            statusCode: 400,
            error: 'Bad Request',
            message: 'Este instrumento solo tiene velas diarias (1d, 1w, 1M)',
          });
          expect(response.headers['cache-control']).toBeUndefined();
        },
      );

      it.each(['1d', '1w', '1M'])('CSPX.L sí tiene el análisis %s', async (interval) => {
        const body = await technical('CSPX.L', interval);

        expect(body.available).toBe(true);
      });

      it('400 con un interval no permitido o un símbolo inválido', async () => {
        await get('/api/v1/instruments/TECH/technical?interval=1m').expect(400);
        await get('/api/v1/instruments/TECH/technical?interval=2h').expect(400);
        await get('/api/v1/instruments/A%24/technical').expect(400);
      });

      it('sin velas responde 200 con available=false y las listas vacías', async () => {
        const body = await technical('NODATA', '1d');

        expect(body).toEqual({
          symbol: 'NODATA',
          interval: '1d',
          available: false,
          asOf: null,
          price: null,
          candles: 0,
          summary: null,
          movingAverages: [],
          oscillators: [],
          pivots: [],
        });
      });

      it('EUR/USD no tiene velas diarias: su análisis 1d no está disponible', async () => {
        const body = await technical('EUR/USD', '1d');

        expect(body.available).toBe(false);
      });

      it('el 200 sin velas también lleva Cache-Control', async () => {
        const response = await get('/api/v1/instruments/NODATA/technical?interval=1h').expect(200);

        expect(response.headers['cache-control']).toBe('public, max-age=30');
      });
    });
  });

  describe('GET /instruments/:symbol/technical/summary', () => {
    const summaryOf = async (symbol: string) => {
      const response = await get(
        `/api/v1/instruments/${encodeURIComponent(symbol)}/technical/summary`,
      ).expect(200);
      return { body: response.body as TechnicalSummaryResponse, headers: response.headers };
    };

    it('devuelve las 8 temporalidades, en orden, con la cabecera de caché', async () => {
      const { body, headers } = await summaryOf('TECH');

      expect(headers['cache-control']).toBe('public, max-age=30');
      expect(body.symbol).toBe('TECH');
      expect(body.items.map((item) => item.interval)).toEqual([...TECHNICAL_TIMEFRAMES]);
      expect(body.items.every((item) => item.available && item.overall !== null)).toBe(true);
    });

    it('la señal de cada temporalidad es la del resumen de su análisis completo', async () => {
      const { body } = await summaryOf('TECH');

      for (const item of body.items) {
        const analysis = await technical('TECH', item.interval);
        expect(item.overall).toEqual(analysis.summary?.overall);
      }
    });

    it('un ETF irlandés: las intradía salen no disponibles y las diarias sí', async () => {
      const { body } = await summaryOf('CSPX.L');

      expect(body.items.map((item) => [item.interval, item.available])).toEqual([
        ['5m', false],
        ['15m', false],
        ['30m', false],
        ['1h', false],
        ['4h', false],
        ['1d', true],
        ['1w', true],
        ['1M', true],
      ]);
      expect(
        body.items.filter((item) => !item.available).every((item) => item.overall === null),
      ).toBe(true);
    });

    it('sin velas: todas las temporalidades salen no disponibles, con overall null', async () => {
      const { body } = await summaryOf('NODATA');

      expect(body.items).toHaveLength(8);
      expect(body.items.every((item) => !item.available && item.overall === null)).toBe(true);
    });

    it('una serie plana: Neutral con puntuación 0 en las temporalidades diarias', async () => {
      const { body } = await summaryOf('FLAT');

      const daily = body.items.filter((item) => ['1d'].includes(item.interval));
      expect(daily[0]?.overall).toMatchObject({ signal: 'neutral', score: 0, buy: 0, sell: 0 });
    });

    it('404 si no existe y 400 con un símbolo inválido', async () => {
      await get('/api/v1/instruments/NOPE/technical/summary').expect(404);
      await get('/api/v1/instruments/A%24/technical/summary').expect(400);
    });

    it('los errores no llevan Cache-Control', async () => {
      const response = await get('/api/v1/instruments/NOPE/technical/summary').expect(404);

      expect(response.headers['cache-control']).toBeUndefined();
      expect((response.body as ApiErrorBody).statusCode).toBe(404);
    });
  });
});
