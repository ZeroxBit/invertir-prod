import type { AddressInfo } from 'node:net';

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { channelForDb } from '@invertir/shared';
import { Redis } from 'ioredis';
import { expect } from 'vitest';

import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';
import { CLOCK } from '../../src/common/clock';
import { PrismaService } from '../../src/prisma/prisma.service';
import { NOW, assertTestDatabase, seedDatabase } from './seed';
import { TEST_REDIS_DB, TEST_REDIS_URL } from './test-db';

/** Zona horaria del sistema en los tests (UTC-5, la del equipo del usuario): con {@link NOW}, hoy es el 1 de abril. */
export const TEST_TIME_ZONE = 'America/Bogota';

/**
 * Nombre real de un canal pub/sub en el Redis de pruebas (índice {@link TEST_REDIS_DB}): lleva el
 * sufijo del índice, como los que usa la API. Así los tests no se mezclan con la app de desarrollo
 * (índice 0), que escucha y publica en los nombres sin sufijo.
 */
export const testChannel = (channel: string): string => channelForDb(channel, TEST_REDIS_DB);

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** La API real (con el reloj fijo en {@link NOW}) contra la base y el Redis de pruebas. */
export interface TestApi {
  app: INestApplication;
  prisma: PrismaService;
  baseUrl: string;
  /** Conexión propia para sembrar claves y publicar, como haría el worker. */
  redis: Redis;
  stop(): Promise<void>;
}

/**
 * Arranca la API en un puerto libre, siembra la base de pruebas (la vacía y la rellena) y vacía el
 * índice 2 de Redis. El reloj es {@link NOW}: "hoy" para el usuario es el 2026-04-01.
 */
export async function startTestApi(): Promise<TestApi> {
  // "Hoy" es el de la zona horaria del sistema: se fija para que los tests no dependan de la máquina.
  const previousTimeZone = process.env['TZ'];
  process.env['TZ'] = TEST_TIME_ZONE;
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(CLOCK)
    .useValue(() => NOW)
    .compile();
  const app = moduleRef.createNestApplication();
  configureApp(app, { corsOrigin: 'http://localhost:3200' });
  await app.listen(0);
  const baseUrl = `http://localhost:${(app.getHttpServer().address() as AddressInfo).port}`;

  const prisma = app.get(PrismaService);
  await assertTestDatabase(prisma);
  await seedDatabase(prisma);

  const redis = new Redis(TEST_REDIS_URL);
  // Solo se vacía el índice 2: el 0 es el de desarrollo y el 1, el del worker.
  expect(redis.options.db).toBe(TEST_REDIS_DB);
  await redis.flushdb();

  return {
    app,
    prisma,
    baseUrl,
    redis,
    async stop() {
      await app.close();
      redis.disconnect();
      if (previousTimeZone === undefined) delete process.env['TZ'];
      else process.env['TZ'] = previousTimeZone;
    },
  };
}

/**
 * Escucha un canal de Redis (`channel` es el nombre base, como `TRACKING_CHANNEL`: se escucha el de
 * la base de datos de pruebas, ver {@link testChannel}) y guarda los mensajes JSON que llegan.
 */
export async function listenToChannel<T>(channel: string): Promise<{
  messages: T[];
  waitFor(count: number): Promise<T[]>;
  stop(): void;
}> {
  const subscriber = new Redis(TEST_REDIS_URL);
  const messages: T[] = [];
  const actual = testChannel(channel);
  subscriber.on('message', (received, message) => {
    if (received === actual) messages.push(JSON.parse(message) as T);
  });
  await subscriber.subscribe(actual);
  return {
    messages,
    async waitFor(count) {
      const deadline = Date.now() + 3000;
      while (messages.length < count) {
        if (Date.now() > deadline) {
          throw new Error(`Solo llegaron ${messages.length} de ${count} mensajes`);
        }
        await sleep(10);
      }
      return messages;
    },
    stop: () => subscriber.disconnect(),
  };
}
