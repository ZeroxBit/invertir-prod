import { Injectable } from '@nestjs/common';
import type { HealthStatus, MarketDataKind, ServiceStatus } from '@invertir/shared';

import { MarketDataKindService } from '../market-data/market-data-kind.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisHealthService } from '../redis/redis-health.service';
import { WorkerHealthService } from './worker-health.service';

/** Tiempo máximo que se espera a leer el tipo de datos; pasado, `marketDataKind` es `null`. */
const MARKET_DATA_KIND_TIMEOUT_MS = 2000;

const toStatus = (healthy: boolean): ServiceStatus => (healthy ? 'up' : 'down');

@Injectable()
export class HealthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisHealthService,
    private readonly marketDataKind: MarketDataKindService,
    private readonly worker: WorkerHealthService,
  ) {}

  async check(): Promise<HealthStatus> {
    // En paralelo: un servicio lento no suma su espera a la del otro.
    const [database, redis, marketDataKind, worker] = await Promise.all([
      this.prisma.isHealthy(),
      this.redis.isHealthy(),
      this.readMarketDataKind(),
      this.worker.read(),
    ]);
    const services = { database: toStatus(database), redis: toStatus(redis) };

    return {
      status: Object.values(services).every((status) => status === 'up') ? 'ok' : 'degraded',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
      services,
      // Con la base de datos caída no se puede saber, aunque haya un valor recordado.
      marketDataKind: database ? marketDataKind : null,
      // Informativo: no cuenta para `status`, con el worker apagado la API sigue `ok`.
      worker,
    };
  }

  /** Tipo de datos de las cotizaciones. Nunca lanza: si no se puede leer a tiempo, `null`. */
  private async readMarketDataKind(): Promise<MarketDataKind | null> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), MARKET_DATA_KIND_TIMEOUT_MS);
    });
    try {
      return await Promise.race([this.marketDataKind.read(), timeout]);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}
