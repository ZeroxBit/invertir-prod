import { Redis } from 'ioredis';

import type { WorkerConfig } from '../config/env.schema';
import { PrismaMarketDataAdmin } from '../db/market-data-admin.store';
import { PrismaSettingsStore } from '../db/settings.store';
import { PrismaService } from '../prisma/prisma.service';
import { parseRedisUrl } from '../redis/redis-options';
import type { ResetConnections } from './reset-cli';

/** Lote de claves por `SCAN` y por `DEL`. */
const BATCH = 500;

/** Conexiones reales de `market-data:reset`: PostgreSQL con Prisma y Redis con ioredis. */
export function connectForReset(config: WorkerConfig): ResetConnections {
  const prisma = new PrismaService({ datasourceUrl: config.databaseUrl });
  const redis = new Redis({
    ...parseRedisUrl(config.redisUrl),
    connectionName: 'worker-reset',
    // Si Redis no está, que falle el comando en lugar de reintentar sin fin.
    maxRetriesPerRequest: 2,
    retryStrategy: (times) => (times > 2 ? null : 200),
  });

  return {
    admin: new PrismaMarketDataAdmin(prisma),
    settings: new PrismaSettingsStore(prisma),
    redis: {
      async scanKeys(pattern) {
        const keys: string[] = [];
        let cursor = '0';
        do {
          const [next, found] = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', BATCH);
          cursor = next;
          keys.push(...found);
        } while (cursor !== '0');
        return [...new Set(keys)];
      },
      async deleteKeys(keys) {
        let deleted = 0;
        for (let i = 0; i < keys.length; i += BATCH) {
          deleted += await redis.del(...keys.slice(i, i + BATCH));
        }
        return deleted;
      },
      async hasKey(key) {
        return (await redis.exists(key)) === 1;
      },
    },
    async close() {
      await prisma.$disconnect();
      redis.disconnect();
    },
  };
}
