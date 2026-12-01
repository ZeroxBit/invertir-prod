import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    // Los tests de integración necesitan PostgreSQL: se ejecutan aparte con `pnpm test:integration`.
    exclude: ['**/node_modules/**', 'test/integration/**'],
    // Entorno mínimo y fijo para que los tests no dependan del .env local de cada máquina.
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://test:test@localhost:5432/test?schema=public',
      API_PORT: '3201',
      CORS_ORIGIN: 'http://localhost:3200',
    },
  },
  plugins: [
    // SWC (en lugar de esbuild) para que se emitan los metadatos de los decoradores
    // (`design:paramtypes`) que necesita la inyección de dependencias de Nest.
    swc.vite({
      module: { type: 'es6' },
    }),
  ],
});
