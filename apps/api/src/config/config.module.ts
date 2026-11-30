import { resolve } from 'node:path';

import { ConfigModule } from '@nestjs/config';

import { validateEnv } from './env.schema';

/**
 * Ruta del `.env` de la raíz del monorepo. Se calcula desde este archivo y no desde el cwd:
 * `src/config` (desarrollo y tests) y `dist/config` (compilado) están a la misma altura,
 * así que son cuatro niveles hasta la raíz (config -> src|dist -> api -> apps -> raíz).
 */
export const ROOT_ENV_FILE = resolve(__dirname, '..', '..', '..', '..', '.env');

/**
 * ConfigModule global. Si el archivo no existe (por ejemplo, en producción) se usan solo las
 * variables del proceso, que además tienen prioridad sobre las del archivo.
 */
export const AppConfigModule = ConfigModule.forRoot({
  isGlobal: true,
  cache: true,
  envFilePath: ROOT_ENV_FILE,
  validate: validateEnv,
});
