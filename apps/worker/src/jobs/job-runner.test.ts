import { MarketDataError } from '@invertir/market-data';
import { UnrecoverableError } from 'bullmq';
import { describe, expect, it } from 'vitest';

import { recordingLogger } from '../../test/helpers/fakes';
import { JOB_NAMES, type JobData, type JobName } from '../constants';
import { JobRunner } from './job-runner';
import type { JobHandler, JobSummary } from './types';

function setup(overrides: Partial<Record<JobName, JobHandler>> = {}) {
  const calls: Array<{ name: string; data: JobData }> = [];
  const handler = (name: JobName, summary: JobSummary): JobHandler => ({
    run: async (data) => {
      calls.push({ name, data });
      return summary;
    },
  });
  const logger = recordingLogger();
  const runner = new JobRunner(
    {
      [JOB_NAMES.catalogSync]: handler('catalog-sync', { symbols: 30, rows: 30, failures: 0 }),
      [JOB_NAMES.backfill]: handler('backfill', { symbols: 0, rows: 0, failures: 0 }),
      [JOB_NAMES.quotesPoll]: handler('quotes-poll', { symbols: 11, rows: 11, failures: 0 }),
      [JOB_NAMES.intradaySync]: handler('intraday-sync', { symbols: 3, rows: 200, failures: 1 }),
      [JOB_NAMES.dailySync]: handler('daily-sync', {
        symbols: 8,
        rows: 90,
        failures: 0,
        detail: 'ETF irlandeses',
      }),
      ...overrides,
    },
    logger,
  );
  return { runner, calls, logger };
}

describe('JobRunner', () => {
  it('despacha cada job a su handler con sus datos', async () => {
    const { runner, calls } = setup();

    await runner.run('quotes-poll', {});
    await runner.run('daily-sync', { scope: 'irish' });

    expect(calls).toEqual([
      { name: 'quotes-poll', data: {} },
      { name: 'daily-sync', data: { scope: 'irish' } },
    ]);
  });

  it('registra el resumen: símbolos, filas escritas y duración', async () => {
    const { runner, logger } = setup();

    await runner.run('quotes-poll');

    expect(logger.text('log')).toMatch(
      /^quotes-poll completado: 11 símbolo\(s\), 11 fila\(s\) escritas, \d+\.\d{2} s$/,
    );
  });

  it('incluye los fallos y las notas en el resumen', async () => {
    const { runner, logger } = setup();

    await runner.run('intraday-sync');
    await runner.run('daily-sync', { scope: 'irish' });

    const text = logger.text('log');
    expect(text).toContain('3 símbolo(s), 200 fila(s) escritas, 1 fallo(s)');
    expect(text).toContain('daily-sync (irish) completado: 8 símbolo(s), 90 fila(s) escritas');
    expect(text).toContain('ETF irlandeses');
  });

  it('el sondeo puntual del arranque se distingue en el log', async () => {
    const { runner, logger } = setup();

    await runner.run('quotes-poll', { staleOnly: true });

    expect(logger.text('log')).toContain('quotes-poll (arranque) completado: 11 símbolo(s)');
  });

  it('un job sin nada que hacer se registra solo en nivel debug', async () => {
    const { runner, logger } = setup();

    await runner.run('backfill');

    expect(logger.text('log')).toBe('');
    expect(logger.text('debug')).toContain('backfill completado: 0 símbolo(s)');
  });

  it('un job desconocido es un UnrecoverableError', async () => {
    const { runner } = setup();

    await expect(runner.run('no-existe')).rejects.toBeInstanceOf(UnrecoverableError);
    await expect(runner.run('no-existe')).rejects.toThrow(/Job desconocido: "no-existe"/);
  });

  it('un error reintentable se relanza como error normal y el log dice que se reintentará', async () => {
    const { runner, logger } = setup({
      [JOB_NAMES.quotesPoll]: {
        run: () => Promise.reject(new MarketDataError('rate_limit', 'demasiadas peticiones')),
      },
    });

    const error = await runner
      .run('quotes-poll', {}, { attempt: 1, attempts: 3 })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(UnrecoverableError);
    expect(logger.text('error')).toContain('intento 1 de 3, se reintentará');
    expect(logger.text('error')).toContain('rate_limit: demasiadas peticiones');
  });

  it('en el último intento ya no se reintentará', async () => {
    const { runner, logger } = setup({
      [JOB_NAMES.quotesPoll]: {
        run: () => Promise.reject(new MarketDataError('network', 'sin red')),
      },
    });

    await runner.run('quotes-poll', {}, { attempt: 3, attempts: 3 }).catch(() => undefined);

    expect(logger.text('error')).toContain('intento 3 de 3, no se reintentará');
  });

  it.each(['budget_exhausted', 'plan', 'auth', 'bad_request'] as const)(
    'un error %s se relanza como UnrecoverableError (sin reintentos)',
    async (code) => {
      const { runner, logger } = setup({
        [JOB_NAMES.quotesPoll]: {
          run: () => Promise.reject(new MarketDataError(code, 'no se puede')),
        },
      });

      await expect(
        runner.run('quotes-poll', {}, { attempt: 1, attempts: 3 }),
      ).rejects.toBeInstanceOf(UnrecoverableError);
      expect(logger.text('error')).toContain('no se reintentará');
    },
  );

  it('no escribe claves ni credenciales de URL en el log de errores', async () => {
    const { runner, logger } = setup({
      [JOB_NAMES.catalogSync]: {
        run: () =>
          Promise.reject(
            new Error('fallo en https://x.test/q?apikey=SECRETA y postgresql://u:clave@h/db'),
          ),
      },
    });

    await runner.run('catalog-sync').catch(() => undefined);

    const text = logger.text('error');
    expect(text).not.toContain('SECRETA');
    expect(text).not.toContain('clave@');
  });
});
