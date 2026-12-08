import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { PrismaService } from '../prisma/prisma.service';
import {
  MARKET_DATA_KIND_SETTING,
  MARKET_DATA_KIND_TTL_MS,
  MarketDataKindService,
} from './market-data-kind.service';

describe('MarketDataKindService', () => {
  const findUnique = vi.fn<(args: unknown) => Promise<{ value: string } | null>>();
  let nowMs: number;
  let service: MarketDataKindService;

  beforeEach(() => {
    findUnique.mockReset();
    nowMs = Date.parse('2026-12-07T12:00:00.000Z');
    service = new MarketDataKindService(
      { appSetting: { findUnique } } as unknown as PrismaService,
      () => new Date(nowMs),
    );
  });

  it('lee la clave market_data_kind de app_settings', async () => {
    findUnique.mockResolvedValue({ value: 'mock' });

    await expect(service.read()).resolves.toBe('mock');

    expect(MARKET_DATA_KIND_SETTING).toBe('market_data_kind');
    expect(findUnique).toHaveBeenCalledWith({
      where: { key: 'market_data_kind' },
      select: { value: true },
    });
  });

  it.each([
    ['mock', 'mock'],
    ['real', 'real'],
    ['otra cosa', null],
    ['', null],
    ['MOCK', null],
  ])('el valor %j se interpreta como %j', async (value, expected) => {
    findUnique.mockResolvedValue({ value });

    await expect(service.read()).resolves.toBe(expected);
  });

  it('sin fila (base de datos nueva) devuelve null', async () => {
    findUnique.mockResolvedValue(null);

    await expect(service.read()).resolves.toBeNull();
  });

  it('no consulta en cada lectura: recuerda el valor durante el plazo', async () => {
    findUnique.mockResolvedValue({ value: 'real' });

    await service.read();
    nowMs += MARKET_DATA_KIND_TTL_MS - 1;
    await expect(service.read()).resolves.toBe('real');

    expect(findUnique).toHaveBeenCalledTimes(1);
  });

  it('pasado el plazo vuelve a consultar y recoge el valor nuevo', async () => {
    findUnique.mockResolvedValueOnce({ value: 'mock' }).mockResolvedValueOnce({ value: 'real' });

    await expect(service.read()).resolves.toBe('mock');
    nowMs += MARKET_DATA_KIND_TTL_MS;
    await expect(service.read()).resolves.toBe('real');

    expect(findUnique).toHaveBeenCalledTimes(2);
  });

  it('también recuerda que no hay valor (null), sin consultar de nuevo', async () => {
    findUnique.mockResolvedValue(null);

    await service.read();
    await service.read();

    expect(findUnique).toHaveBeenCalledTimes(1);
  });

  it('las lecturas simultáneas comparten una sola consulta', async () => {
    let resolve!: (value: { value: string }) => void;
    findUnique.mockReturnValue(new Promise((r) => (resolve = r)));

    const reads = Promise.all([service.read(), service.read(), service.read()]);
    resolve({ value: 'mock' });

    await expect(reads).resolves.toEqual(['mock', 'mock', 'mock']);
    expect(findUnique).toHaveBeenCalledTimes(1);
  });

  it('si la consulta falla, lanza el error, no guarda nada y la siguiente lectura reintenta', async () => {
    findUnique.mockRejectedValueOnce(new Error('connection refused'));
    findUnique.mockResolvedValueOnce({ value: 'mock' });

    await expect(service.read()).rejects.toThrow('connection refused');
    await expect(service.read()).resolves.toBe('mock');

    expect(findUnique).toHaveBeenCalledTimes(2);
  });
});
