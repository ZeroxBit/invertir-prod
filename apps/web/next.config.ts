import path from 'node:path';
import { loadEnvConfig } from '@next/env';
import type { NextConfig } from 'next';

// Next solo lee los `.env` de su propia carpeta (apps/web), pero el monorepo tiene un único `.env`
// en la raíz. Lo cargamos aquí, con la ruta resuelta respecto a este archivo y no al cwd.
// `forceReload` es imprescindible: Next ya ejecutó `loadEnvConfig` para apps/web antes de leer
// este archivo y sin él la llamada devolvería esa caché sin leer el `.env` de la raíz.
// Las variables que ya existan en el entorno del proceso (por ejemplo, NODE_ENV) tienen prioridad.
const rootDir = path.resolve(__dirname, '../..');
loadEnvConfig(rootDir, process.env.NODE_ENV !== 'production', console, true);

const nextConfig: NextConfig = {
  reactStrictMode: true,
};

export default nextConfig;
