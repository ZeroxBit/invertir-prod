import { redactUrl } from '../common/redact';
import { parseWorkerConfig, type WorkerConfig } from '../config/env.schema';
import { describeDataKind, type MarketDataAdmin, type SettingsStore } from '../data-kind/data-kind';
import {
  QUOTE_KEY_PATTERN,
  previewReset,
  resetMarketData,
  type RedisQuoteKeys,
} from '../data-kind/reset';
import { HEARTBEAT_KEY } from '../constants';
import { describeError } from '../jobs/errors';
import { parseRedisUrl } from '../redis/redis-options';

/** Entrada y salida del script, sustituibles en los tests. */
export interface CliIo {
  /** Escribe una línea (o varias) en la salida estándar. */
  print(text: string): void;
  /** Escribe una línea en la salida de errores. */
  printError(text: string): void;
  /** Muestra la pregunta y devuelve la respuesta (vacía si no hay más entrada). */
  ask(question: string): Promise<string>;
}

/** Conexiones que usa el script; `close` las cierra. */
export interface ResetConnections {
  admin: MarketDataAdmin;
  settings: SettingsStore;
  redis: RedisQuoteKeys & { hasKey(key: string): Promise<boolean> };
  close(): Promise<void>;
}

export interface ResetCliOptions {
  argv: readonly string[];
  env: Readonly<Record<string, string | undefined>>;
  io: CliIo;
  /** Abre las conexiones (en producción, PostgreSQL con Prisma y Redis con ioredis). */
  connect(config: WorkerConfig): ResetConnections;
}

/** Códigos de salida del script. */
export const EXIT_OK = 0;
export const EXIT_FAILED = 1;

const USAGE = `Uso: pnpm --filter @invertir/worker market-data:reset [--yes]

Borra las velas (candles_1m y candles_1d) y las cotizaciones (quotes_latest y las claves quote:* de
Redis) guardadas y registra el tipo de datos (mock o real) según MARKET_DATA_PROVIDER. No toca los
instrumentos. Sirve para cambiar entre datos simulados y reales.

  --yes, -y   no pide confirmación`;

/** Hosts que cuentan como «esta máquina». */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/** `true` si la URL apunta a esta máquina. */
export function isLocalUrl(value: string): boolean {
  try {
    return LOCAL_HOSTS.has(new URL(value).hostname);
  } catch {
    return false;
  }
}

/** Interpreta los argumentos: solo `--yes`/`-y` y `--help`/`-h`. */
export function parseResetArgs(argv: readonly string[]): {
  yes: boolean;
  help: boolean;
  unknown: string[];
} {
  const result = { yes: false, help: false, unknown: [] as string[] };
  for (const arg of argv) {
    if (arg === '--yes' || arg === '-y') result.yes = true;
    else if (arg === '--help' || arg === '-h') result.help = true;
    else result.unknown.push(arg);
  }
  return result;
}

/** `true` si la respuesta es una confirmación («si» o «sí», sin distinguir mayúsculas). */
export function isConfirmation(answer: string): boolean {
  const normalized = answer.trim().toLowerCase();
  return normalized === 'si' || normalized === 'sí';
}

/**
 * Script `market-data:reset`. Devuelve el código de salida: 0 si limpió la BD o el usuario canceló, 1 si se
 * negó o falló.
 *
 * Se niega si `DATABASE_URL` o `REDIS_URL` no apuntan a localhost. Antes de borrar muestra la BD y
 * el índice de Redis (sin credenciales) y pide escribir «si», salvo con `--yes`.
 */
export async function runMarketDataReset(options: ResetCliOptions): Promise<number> {
  const { io } = options;
  const args = parseResetArgs(options.argv);
  if (args.help) {
    io.print(USAGE);
    return EXIT_OK;
  }
  if (args.unknown.length > 0) {
    io.printError(`Argumento desconocido: ${args.unknown.join(' ')}\n\n${USAGE}`);
    return EXIT_FAILED;
  }

  let config: WorkerConfig;
  try {
    config = parseWorkerConfig(options.env);
  } catch (error) {
    io.printError(error instanceof Error ? error.message : describeError(error));
    return EXIT_FAILED;
  }

  const target = describeTarget(config);
  if (!isLocalUrl(config.databaseUrl) || !isLocalUrl(config.redisUrl)) {
    io.printError(
      'Por seguridad solo se limpia una base de datos y un Redis locales, y esta configuración ' +
        `apunta a otro sitio (${target.database}; ${target.redis}). Revisa DATABASE_URL y REDIS_URL.`,
    );
    return EXIT_FAILED;
  }

  const connections = options.connect(config);
  try {
    const deps = {
      admin: connections.admin,
      settings: connections.settings,
      redis: connections.redis,
      provider: config.marketDataProvider,
    };
    const preview = await previewReset(deps);

    io.print(
      [
        'Se va a borrar el historial de mercado guardado:',
        `  PostgreSQL: ${target.database}`,
        `    - candles_1m: ${preview.counts.candles1m} filas`,
        `    - candles_1d: ${preview.counts.candles1d} filas`,
        `    - quotes_latest: ${preview.counts.quotesLatest} filas`,
        '    (los instrumentos y app_settings no se tocan)',
        `  Redis: ${target.redis}: ${preview.quoteKeys} claves ${QUOTE_KEY_PATTERN}`,
        `Tipo de datos registrado: ${preview.currentKind ? describeDataKind(preview.currentKind) : 'ninguno'}`,
        `Tipo de datos que quedará (MARKET_DATA_PROVIDER=${config.marketDataProvider}): ${describeDataKind(preview.newKind)}`,
      ].join('\n'),
    );
    if (await connections.redis.hasKey(HEARTBEAT_KEY)) {
      io.print(
        'AVISO: hay un latido reciente del worker en Redis; parece que sigue en marcha. Detenlo antes de limpiar.',
      );
    }

    if (!args.yes) {
      const answer = await io.ask('Escribe "si" para continuar: ');
      if (!isConfirmation(answer)) {
        io.print('Cancelado: no se ha borrado nada.');
        return EXIT_OK; // cancelar no es un error: así pnpm no lo presenta como un fallo
      }
    }

    const { deletedKeys } = await resetMarketData(deps);
    io.print(
      `Listo: velas y cotizaciones borradas, ${deletedKeys} claves ${QUOTE_KEY_PATTERN} eliminadas de Redis ` +
        `y la base de datos queda registrada con datos ${describeDataKind(preview.newKind)}. ` +
        'Ya puedes arrancar el worker; el histórico se vuelve a cargar solo.',
    );
    return EXIT_OK;
  } catch (error) {
    io.printError(`No se pudo limpiar: ${describeError(error)}`);
    return EXIT_FAILED;
  } finally {
    await connections.close();
  }
}

/** BD y Redis que se van a limpiar, sin credenciales. */
function describeTarget(config: WorkerConfig): { database: string; redis: string } {
  let redisIndex = 0;
  try {
    redisIndex = parseRedisUrl(config.redisUrl).db ?? 0;
  } catch {
    // El esquema ya validó la URL; un índice inválido se detecta al conectar.
  }
  const redisHost = redactUrl(config.redisUrl).replace(/\/\d+$/, '');
  return {
    database: redactUrl(config.databaseUrl),
    redis: `${redisHost}, índice ${redisIndex}`,
  };
}
