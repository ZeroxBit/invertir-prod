import { resolve } from 'node:path';

import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { WORKER_CONFIG } from '../constants';
import { parseWorkerConfig } from './env.schema';

/**
 * Ruta del `.env` de la raíz del monorepo. Se calcula desde este archivo y no desde el cwd:
 * `src/config` (desarrollo y tests) y `dist/config` (compilado) están a la misma altura,
 * así que son cuatro niveles hasta la raíz (config -> src|dist -> worker -> apps -> raíz).
 */
export const ROOT_ENV_FILE = resolve(__dirname, '..', '..', '..', '..', '.env');

/**
 * Carga el `.env` de la raíz (si existe) en `process.env` SIN pisar las variables que ya estén
 * definidas en el proceso, y publica la configuración validada con el token `WORKER_CONFIG`.
 *
 * La fábrica de `market-data` lee sus claves (`TWELVE_DATA_API_KEY`...) directamente de
 * `process.env`, por eso hace falta que el archivo se vuelque ahí.
 */
@Global()
@Module({
  imports: [ConfigModule.forRoot({ envFilePath: ROOT_ENV_FILE, ignoreEnvFile: false })],
  providers: [{ provide: WORKER_CONFIG, useFactory: () => parseWorkerConfig(process.env) }],
  exports: [WORKER_CONFIG],
})
export class AppConfigModule {}
