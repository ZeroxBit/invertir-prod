import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

import { PrismaClient } from '@prisma/client';

import { ADMIN_DATABASE_URL, TEST_DATABASE_URL, TEST_DB_NAME } from './constants';

/**
 * Prepara la BD de las pruebas de integración: la crea si no existe (conectando a la BD de
 * mantenimiento `postgres`, no a la de desarrollo) y aplica las migraciones con `prisma migrate
 * deploy`. Es idempotente.
 */
export default async function setup(): Promise<void> {
  const admin = new PrismaClient({ datasourceUrl: ADMIN_DATABASE_URL });
  try {
    const existing = await admin.$queryRaw<
      Array<{ exists: boolean }>
    >`SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = ${TEST_DB_NAME}) AS exists`;
    if (!existing[0]?.exists) {
      // El nombre es una constante de este archivo, no una entrada externa.
      await admin.$executeRawUnsafe(`CREATE DATABASE ${TEST_DB_NAME}`);
    }
  } finally {
    await admin.$disconnect();
  }

  const workerDir = resolve(__dirname, '..', '..');
  execFileSync(
    resolve(workerDir, 'node_modules', '.bin', 'prisma'),
    ['migrate', 'deploy', '--schema', '../../prisma/schema.prisma'],
    {
      cwd: workerDir,
      env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
      stdio: 'pipe',
    },
  );
}
