import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Las pruebas de integración (BD y Redis reales) van aparte: `pnpm test:integration`.
    include: ['src/**/*.test.ts'],
    // Entorno mínimo y fijo para que los tests no dependan del .env local de cada máquina.
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://test:test@localhost:5432/test?schema=public',
      REDIS_URL: 'redis://localhost:6379/15',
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
