import { Injectable } from '@nestjs/common';
import type { HealthStatus, ServiceStatus } from '@invertir/shared';

import { PrismaService } from '../prisma/prisma.service';
import { RedisHealthService } from '../redis/redis-health.service';

const toStatus = (healthy: boolean): ServiceStatus => (healthy ? 'up' : 'down');

@Injectable()
export class HealthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisHealthService,
  ) {}

  async check(): Promise<HealthStatus> {
    // En paralelo: un servicio lento no suma su espera a la del otro.
    const [database, redis] = await Promise.all([this.prisma.isHealthy(), this.redis.isHealthy()]);
    const services = { database: toStatus(database), redis: toStatus(redis) };

    return {
      status: Object.values(services).every((status) => status === 'up') ? 'ok' : 'degraded',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
      services,
    };
  }
}
