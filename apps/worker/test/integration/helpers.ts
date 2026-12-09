import { Redis } from 'ioredis';

import { PrismaService } from '../../src/prisma/prisma.service';
import { TEST_DATABASE_URL, TEST_DB_NAME, TEST_REDIS_DB, TEST_REDIS_URL } from './constants';

/** Falla si el entorno no apunta a los recursos de prueba: protege la BD y el Redis de desarrollo. */
export function assertTestEnvironment(): void {
  if (!process.env.DATABASE_URL?.includes(`/${TEST_DB_NAME}?`)) {
    throw new Error(`DATABASE_URL no apunta a ${TEST_DB_NAME}: se aborta para no tocar otra BD`);
  }
  if (process.env.REDIS_URL !== TEST_REDIS_URL) {
    throw new Error(`REDIS_URL no es ${TEST_REDIS_URL}: se aborta para no tocar otro Redis`);
  }
  if (process.env.MARKET_DATA_PROVIDER !== 'mock') {
    throw new Error('MARKET_DATA_PROVIDER debe ser mock en las pruebas de integración');
  }
}

export function createPrisma(): PrismaService {
  assertTestEnvironment();
  return new PrismaService({ datasourceUrl: TEST_DATABASE_URL });
}

export function createRedis(): Redis {
  assertTestEnvironment();
  return new Redis(TEST_REDIS_URL);
}

/**
 * Vacía las tablas de mercado (las velas caen en cascada), los ajustes, las noticias, el calendario
 * de resultados y los filtros guardados, y reinicia los ids. Las noticias y sus categorías generales,
 * el calendario y los filtros guardados no cuelgan de `instruments`, así que van por su lado.
 */
export async function resetDatabase(prisma: PrismaService): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE instruments, app_settings, news_articles, news_feeds, earnings_calendar, ' +
      'earnings_calendar_sync, saved_screens RESTART IDENTITY CASCADE',
  );
}

/** Vacía la base 1 de Redis (nunca la 0). */
export async function resetRedis(redis: Redis): Promise<void> {
  if (redis.options.db !== TEST_REDIS_DB) {
    throw new Error(`Se esperaba el índice ${TEST_REDIS_DB} de Redis y no se vacía otro`);
  }
  await redis.flushdb();
}

/** Espera a que `check` devuelva un valor no vacío, sondeando cada 250 ms. */
export async function waitFor<T>(
  description: string,
  check: () => Promise<T | undefined | null | false>,
  timeoutMs = 45_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Tiempo agotado esperando: ${description}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}
