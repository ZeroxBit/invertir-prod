import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

import { PrismaClient } from '@prisma/client';
import { Redis } from 'ioredis';

import {
  ADMIN_DATABASE_URL,
  TEST_DATABASE_NAME,
  TEST_DATABASE_TIMEZONE,
  TEST_DATABASE_URL,
  TEST_REDIS_URL,
} from './test-db';

const API_ROOT = resolve(__dirname, '..', '..');
const PRISMA_BIN = resolve(API_ROOT, 'node_modules', '.bin', 'prisma');

/**
 * Prepara la base de datos de pruebas: la crea si no existe, le fija la zona horaria y aplica las
 * migraciones de `prisma/migrations` (`prisma migrate deploy`, con `DATABASE_URL` en el entorno).
 * También comprueba que Redis responde.
 */
export async function setup(): Promise<void> {
  await ensureDatabase();
  migrate();
  await ensureRedis();
}

/** Falla con un mensaje claro si Redis no está levantado, en lugar de colgar los tests. */
async function ensureRedis(): Promise<void> {
  const redis = new Redis(TEST_REDIS_URL, {
    lazyConnect: true,
    maxRetriesPerRequest: 0,
    retryStrategy: () => null,
    connectTimeout: 3000,
  });
  redis.on('error', () => undefined);
  try {
    await redis.connect();
    await redis.ping();
  } catch (error) {
    throw new Error(
      `No se puede conectar a Redis (${TEST_REDIS_URL}): ¿está levantado? Ejecuta \`docker compose up -d\`. ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  } finally {
    redis.disconnect();
  }
}

async function ensureDatabase(): Promise<void> {
  const admin = new PrismaClient({ datasourceUrl: ADMIN_DATABASE_URL });
  try {
    const found = await admin.$queryRaw<
      { exists: number }[]
    >`SELECT 1 AS exists FROM pg_database WHERE datname = ${TEST_DATABASE_NAME}`;
    if (found.length === 0) {
      // El nombre es una constante del repositorio: no se puede parametrizar un CREATE DATABASE.
      await admin.$executeRawUnsafe(`CREATE DATABASE ${TEST_DATABASE_NAME}`);
    }
    await admin.$executeRawUnsafe(
      `ALTER DATABASE ${TEST_DATABASE_NAME} SET timezone TO '${TEST_DATABASE_TIMEZONE}'`,
    );
  } finally {
    await admin.$disconnect();
  }
}

function migrate(): void {
  execFileSync(PRISMA_BIN, ['migrate', 'deploy', '--schema', '../../prisma/schema.prisma'], {
    cwd: API_ROOT,
    env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
    stdio: 'pipe',
  });
}
