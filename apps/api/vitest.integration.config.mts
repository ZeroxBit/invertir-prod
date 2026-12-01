import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// La extensión `.js` es la que exige TypeScript en un `.mts` (nodenext); Vite la resuelve al `.ts`.
import { TEST_DATABASE_URL, TEST_REDIS_URL } from './test/integration/test-db.js';

/**
 * Tests de integración: la API real contra PostgreSQL + TimescaleDB, en una base de datos propia
 * (`invertir_test_api`, en el contenedor de desarrollo). El `globalSetup` la crea si no existe y
 * aplica las migraciones; Redis es el mismo contenedor, con el índice 2. Se ejecutan con
 * `pnpm test:integration` (requiere `docker compose up -d`).
 */
export default defineConfig({
  test: {
    include: ['test/integration/**/*.integration.test.ts'],
    globalSetup: ['./test/integration/global-setup.ts'],
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: TEST_DATABASE_URL,
      REDIS_URL: TEST_REDIS_URL,
      API_PORT: '3201',
      CORS_ORIGIN: 'http://localhost:3200',
    },
    // Todos comparten la misma base de datos: un solo archivo a la vez.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
  plugins: [
    swc.vite({
      module: { type: 'es6' },
    }),
  ],
});
