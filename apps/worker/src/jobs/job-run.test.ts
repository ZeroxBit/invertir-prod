import { MarketDataError } from '@invertir/market-data';
import { UnrecoverableError } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';

import { JobRun } from './job-run';
import type { JobLogger } from './types';

const silentLogger = (): JobLogger => ({
  debug: vi.fn(),
  log: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
});

const failWith = (code: ConstructorParameters<typeof MarketDataError>[0]) => () =>
  Promise.reject(new MarketDataError(code, `fallo ${code}`));

describe('JobRun', () => {
  it('devuelve el resultado de las unidades que salen bien', async () => {
    const run = new JobRun('prueba', silentLogger());

    await expect(run.attempt('A', async () => 42)).resolves.toBe(42);
    expect(run.succeeded).toBe(1);
    expect(() => run.finish()).not.toThrow();
  });

  it('un fallo por símbolo no tumba el job si otros salieron bien', async () => {
    const logger = silentLogger();
    const run = new JobRun('prueba', logger);

    await run.attempt('velas 1d de AAPL', async () => 1);
    await expect(run.attempt('velas 1d de ZZZ', failWith('not_found'))).resolves.toBeUndefined();
    await run.attempt('velas 1d de BTC/USD', failWith('network'));

    expect(run.failures).toHaveLength(2);
    expect(logger.warn).toHaveBeenCalledTimes(2);
    expect(() => run.finish()).not.toThrow();
  });

  it('si todo falla con un error reintentable, finish lanza un error normal (reintento)', async () => {
    const run = new JobRun('prueba', silentLogger());
    await run.attempt('A', failWith('rate_limit'));
    await run.attempt('B', failWith('rate_limit'));

    let thrown: unknown;
    try {
      run.finish();
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(Error);
    expect(thrown).not.toBeInstanceOf(UnrecoverableError);
  });

  it('si todo falla con errores no reintentables, finish lanza UnrecoverableError', async () => {
    const run = new JobRun('prueba', silentLogger());
    await run.attempt('A', failWith('plan'));
    await run.attempt('B', failWith('not_found'));

    expect(() => run.finish()).toThrow(UnrecoverableError);
  });

  it('con errores mezclados y ningún éxito prefiere el reintentable', async () => {
    const run = new JobRun('prueba', silentLogger());
    await run.attempt('A', failWith('not_found'));
    await run.attempt('B', failWith('network'));

    let thrown: unknown;
    try {
      run.finish();
    } catch (error) {
      thrown = error;
    }
    expect(thrown).not.toBeInstanceOf(UnrecoverableError);
    expect((thrown as Error).message).toContain('network');
  });

  it('budget_exhausted y auth paran el job en el acto con UnrecoverableError', async () => {
    const logger = silentLogger();
    const run = new JobRun('prueba', logger);

    await expect(run.attempt('A', failWith('budget_exhausted'))).rejects.toBeInstanceOf(
      UnrecoverableError,
    );
    await expect(run.attempt('B', failWith('auth'))).rejects.toBeInstanceOf(UnrecoverableError);
    expect(logger.error).toHaveBeenCalledTimes(2);
  });

  it('con retryPartial, un fallo reintentable parcial también lanza', async () => {
    const run = new JobRun('prueba', silentLogger());
    await run.attempt('A', async () => 1);
    await run.attempt('B', failWith('network'));

    expect(() => run.finish()).not.toThrow();
    expect(() => run.finish({ retryPartial: true })).toThrow(/network/);
  });

  it('con retryPartial, un fallo parcial no reintentable no lanza', async () => {
    const run = new JobRun('prueba', silentLogger());
    await run.attempt('A', async () => 1);
    await run.attempt('B', failWith('not_found'));

    expect(() => run.finish({ retryPartial: true })).not.toThrow();
  });

  it('un error ajeno al proveedor (BD, bug) se trata como reintentable', async () => {
    const run = new JobRun('prueba', silentLogger());
    await run.attempt('A', () => Promise.reject(new Error('conexión perdida')));

    expect(() => run.finish()).toThrow(/conexión perdida/);
    expect(run.failures[0]?.action).toBe('retry');
  });
});
