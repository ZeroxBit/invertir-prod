import { Injectable } from '@nestjs/common';
import type { HealthStatus, ServiceStatus } from '@invertir/shared';

import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class HealthService {
  constructor(private readonly prisma: PrismaService) {}

  async check(): Promise<HealthStatus> {
    const database: ServiceStatus = (await this.prisma.isHealthy()) ? 'up' : 'down';
    const services = { database };

    return {
      status: Object.values(services).every((status) => status === 'up') ? 'ok' : 'degraded',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
      services,
    };
  }
}
