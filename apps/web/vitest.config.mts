import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: { '@': path.resolve(import.meta.dirname, 'src') },
  },
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    // Entorno fijo para que los tests no dependan del .env de la raíz.
    env: {
      NODE_ENV: 'test',
      NEXT_PUBLIC_API_URL: 'http://api.test',
    },
  },
});
