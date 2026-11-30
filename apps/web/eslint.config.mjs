import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';
import prettier from 'eslint-config-prettier';
import rootConfig from '../../eslint.config.mjs';

/**
 * Extiende la configuración raíz (JS + TypeScript recomendados, Prettier) con las reglas de Next.js.
 */
export default defineConfig(
  rootConfig,
  nextVitals,
  nextTs,
  globalIgnores(['.next/**', 'next-env.d.ts']),
  // Debe ir al final: desactiva las reglas que chocan con Prettier.
  prettier,
);
