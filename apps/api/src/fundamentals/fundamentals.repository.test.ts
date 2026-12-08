import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { PrismaService } from '../prisma/prisma.service';
import { FundamentalsRepository } from './fundamentals.repository';
import type { StatusRow } from './fundamentals.types';

const AT = new Date('2026-12-07T12:00:00.000Z');
const observed = (overrides: Partial<StatusRow> = {}): StatusRow => ({
  status: 'ready',
  message: null,
  requestedAt: null,
  secFetchedAt: new Date('2026-11-20T00:00:00.000Z'),
  finnhubFetchedAt: null,
  updatedAt: new Date('2026-11-20T00:00:00.000Z'),
  ...overrides,
});

const sqlOf = (call: unknown[]): Prisma.Sql => {
  const [strings, ...values] = call;
  return Prisma.sql(strings as unknown as TemplateStringsArray, ...(values as unknown[]));
};
const flat = (sql: Prisma.Sql) => sql.text.replace(/\s+/g, ' ').trim();

describe('FundamentalsRepository.recordRequest', () => {
  const executeRaw = vi.fn();
  let repository: FundamentalsRepository;

  beforeEach(() => {
    executeRaw.mockReset().mockResolvedValue(1);
    repository = new FundamentalsRepository({
      $executeRaw: executeRaw,
    } as unknown as PrismaService);
  });

  describe('sin fila (observed null)', () => {
    it('inserta la fila pending con requested_at, y no hace nada si ya existe (ON CONFLICT DO NOTHING)', async () => {
      await repository.recordRequest(7, null, AT);

      const sql = sqlOf(executeRaw.mock.calls[0] as unknown[]);
      expect(flat(sql)).toBe(
        "INSERT INTO fundamentals_status (instrument_id, status, requested_at, updated_at) VALUES ($1, 'pending', $2::timestamptz, $3::timestamptz) ON CONFLICT (instrument_id) DO NOTHING",
      );
      expect(sql.values).toEqual([7, AT.toISOString(), AT.toISOString()]);
    });

    it('devuelve true solo si insertó la fila', async () => {
      executeRaw.mockResolvedValueOnce(1);
      await expect(repository.recordRequest(7, null, AT)).resolves.toBe(true);

      executeRaw.mockResolvedValueOnce(0); // otra petición la creó antes
      await expect(repository.recordRequest(7, null, AT)).resolves.toBe(false);
    });
  });

  describe('con fila (compare-and-swap)', () => {
    it('actualiza requested_at SOLO si la fila sigue como se leyó (estado, requested_at y sec_fetched_at)', async () => {
      await repository.recordRequest(7, observed(), AT);

      const sql = sqlOf(executeRaw.mock.calls[0] as unknown[]);
      const text = flat(sql);
      expect(text).toContain('UPDATE fundamentals_status SET requested_at = $1::timestamptz');
      expect(text).toContain('WHERE instrument_id = $2');
      expect(text).toContain('AND status = $3::fundamentals_state');
      expect(text).toContain('AND requested_at IS NOT DISTINCT FROM $4::timestamptz');
      expect(text).toContain('AND sec_fetched_at IS NOT DISTINCT FROM $5::timestamptz');
      expect(sql.values).toEqual([AT.toISOString(), 7, 'ready', null, '2026-11-20T00:00:00.000Z']);
    });

    it('compara con los valores leídos, también cuando ya había una solicitud', async () => {
      await repository.recordRequest(
        7,
        observed({
          status: 'pending',
          requestedAt: new Date('2026-12-07T11:50:00.000Z'),
          secFetchedAt: null,
        }),
        AT,
      );

      expect(sqlOf(executeRaw.mock.calls[0] as unknown[]).values).toEqual([
        AT.toISOString(),
        7,
        'pending',
        '2026-12-07T11:50:00.000Z',
        null,
      ]);
    });

    it('no toca updated_at: la antigüedad de un error o un unavailable es la de cuando los escribió el worker', async () => {
      await repository.recordRequest(7, observed(), AT);

      expect(flat(sqlOf(executeRaw.mock.calls[0] as unknown[]))).not.toContain('updated_at');
    });

    it('devuelve true solo si cambió una fila (la que gana la carrera)', async () => {
      executeRaw.mockResolvedValueOnce(1);
      await expect(repository.recordRequest(7, observed(), AT)).resolves.toBe(true);

      executeRaw.mockResolvedValueOnce(0); // otra petición cambió requested_at antes
      await expect(repository.recordRequest(7, observed(), AT)).resolves.toBe(false);
    });

    it('todos los valores van como parámetros, nunca dentro del SQL', async () => {
      await repository.recordRequest(7, observed({ status: 'error' }), AT);

      const { text } = sqlOf(executeRaw.mock.calls[0] as unknown[]);
      expect(text).not.toContain('2026');
      expect(text).not.toContain('error');
    });
  });
});

describe('FundamentalsRepository: lecturas', () => {
  const prisma = {
    instrument: { findUnique: vi.fn() },
    fundamentalsStatus: { findUnique: vi.fn() },
    companyProfile: { findUnique: vi.fn() },
    quoteLatest: { findUnique: vi.fn() },
    financialStatement: { findMany: vi.fn() },
    earningsReport: { findMany: vi.fn() },
    analystRecommendation: { findMany: vi.fn() },
  };
  let repository: FundamentalsRepository;

  beforeEach(() => {
    for (const model of Object.values(prisma))
      for (const fn of Object.values(model)) fn.mockReset();
    repository = new FundamentalsRepository(prisma as unknown as PrismaService);
  });

  it('los estados salen del más reciente al más antiguo y limitados', async () => {
    await repository.findStatements(7, 'quarter', 12);

    expect(prisma.financialStatement.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { instrumentId: 7, periodType: 'quarter' },
        orderBy: { periodEnd: 'desc' },
        take: 12,
      }),
    );
  });

  it('las recomendaciones salen del mes más reciente al más antiguo', async () => {
    await repository.findRecommendations(7, 12);

    expect(prisma.analystRecommendation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { instrumentId: 7 },
        orderBy: { period: 'desc' },
        take: 12,
      }),
    );
  });

  it('los resultados salen por año y trimestre descendentes', async () => {
    await repository.findEarnings(7);

    expect(prisma.earningsReport.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ orderBy: [{ fiscalYear: 'desc' }, { fiscalQuarter: 'desc' }] }),
    );
  });

  it('el instrumento se busca por símbolo y solo trae lo necesario', async () => {
    await repository.findInstrument('KO');

    expect(prisma.instrument.findUnique).toHaveBeenCalledWith({
      where: { symbol: 'KO' },
      select: { id: true, symbol: true, type: true, currency: true },
    });
  });
});
