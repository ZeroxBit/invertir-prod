import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// Pruebas de integración: BD `invertir_test_worker` (PostgreSQL + TimescaleDB, puerto 5442) y
// Redis con el índice 1 (puerto 6390). Requieren `docker compose up -d`. Ver test/integration.
export default defineConfig({
  test: {
    include: ['test/integration/**/*.integration.test.ts'],
    globalSetup: ['test/integration/global-setup.ts'],
    // Comparten la misma BD y el mismo Redis: un archivo detrás de otro.
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 120_000,
    env: {
      NODE_ENV: 'test',
      DATABASE_URL:
        'postgresql://invertir:invertir_dev@localhost:5442/invertir_test_worker?schema=public',
      REDIS_URL: 'redis://localhost:6390/1',
      // Siempre el mock: estas pruebas nunca deben gastar créditos de un proveedor real.
      MARKET_DATA_PROVIDER: 'mock',
      // Nunca la SEC ni Finnhub reales desde las pruebas (las de fundamentales usan clientes con
      // las fixtures de packages/fundamentals).
      SEC_USER_AGENT: '',
      FINNHUB_API_KEY: '',
    },
  },
  plugins: [swc.vite({ module: { type: 'es6' } })],
});
