import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PrismaService } from '../prisma/prisma.service';
import { HealthService } from './health.service';

function createService(isHealthy: boolean): HealthService {
  const prisma = { isHealthy: vi.fn().mockResolvedValue(isHealthy) };
  return new HealthService(prisma as unknown as PrismaService);
}

describe('HealthService', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('devuelve ok con la base de datos arriba', async () => {
    const result = await createService(true).check();

    expect(result.status).toBe('ok');
    expect(result.services).toEqual({ database: 'up' });
  });

  it('devuelve degraded con la base de datos abajo', async () => {
    const result = await createService(false).check();

    expect(result.status).toBe('degraded');
    expect(result.services).toEqual({ database: 'down' });
  });

  it('incluye la fecha en ISO 8601 y el uptime en segundos enteros', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-15T10:30:00.000Z'));

    const result = await createService(true).check();

    expect(result.timestamp).toBe('2026-01-15T10:30:00.000Z');
    expect(Number.isInteger(result.uptimeSeconds)).toBe(true);
    expect(result.uptimeSeconds).toBeGreaterThanOrEqual(0);
  });
});
