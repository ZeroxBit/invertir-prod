import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PrismaService } from './prisma.service';

describe('PrismaService.isHealthy', () => {
  let service: PrismaService;
  let queryRaw: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    service = new PrismaService();
    queryRaw = vi.fn();
    // Sustituye la consulta real: estos tests no necesitan una base de datos.
    Object.defineProperty(service, '$queryRaw', { value: queryRaw });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('devuelve true si SELECT 1 responde', async () => {
    queryRaw.mockResolvedValue([{ '?column?': 1 }]);

    await expect(service.isHealthy()).resolves.toBe(true);
    expect(queryRaw).toHaveBeenCalledTimes(1);
  });

  it('devuelve false, sin lanzar, si la consulta falla', async () => {
    queryRaw.mockRejectedValue(new Error("Can't reach database server"));

    await expect(service.isHealthy()).resolves.toBe(false);
  });

  it('devuelve false si la base de datos no responde dentro del tiempo límite', async () => {
    vi.useFakeTimers();
    queryRaw.mockReturnValue(new Promise(() => undefined));

    const result = service.isHealthy(2000);
    await vi.advanceTimersByTimeAsync(1999);
    let settled = false;
    void result.then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    await expect(result).resolves.toBe(false);
  });

  it('usa un tiempo límite de 2 segundos por defecto', async () => {
    vi.useFakeTimers();
    queryRaw.mockReturnValue(new Promise(() => undefined));

    const result = service.isHealthy();
    await vi.advanceTimersByTimeAsync(2000);

    await expect(result).resolves.toBe(false);
  });
});
