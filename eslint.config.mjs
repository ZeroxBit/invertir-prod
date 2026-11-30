import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import prettier from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/**
 * Configuración base de ESLint (flat config) para todo el monorepo.
 * Los paquetes pueden reutilizarla o extenderla desde su propio eslint.config.mjs.
 */
export default defineConfig(
  {
    ignores: ['**/dist', '**/.next', '**/node_modules', '**/coverage', '**/.turbo'],
  },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 2022,
      globals: { ...globals.node },
    },
  },
  // Debe ir al final: desactiva las reglas que chocan con Prettier.
  prettier,
);
