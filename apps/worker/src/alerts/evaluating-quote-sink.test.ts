import type { Quote } from '@invertir/shared';
import { describe, expect, it, vi } from 'vitest';

import { RecordingQuoteSink, recordingLogger } from '../../test/helpers/fakes';
import type { AlertEvaluator } from './alert-evaluator';
import { EvaluatingQuoteSink } from './evaluating-quote-sink';

const QUOTE: Quote = {
  symbol: 'AAPL',
  price: 200,
  change: 1,
  changePercent: 0.5,
  volume: 10,
  previousClose: 199,
  dayHigh: 201,
  dayLow: 198,
  updatedAt: '2026-11-30T16:00:00.000Z',
};
const IDS = new Map([['AAPL', 1]]);

function setup() {
  const inner = new RecordingQuoteSink();
  const calls: string[] = [];
  const evaluate = vi.fn<AlertEvaluator['evaluate']>(async () => {
    calls.push('evaluar');
    return { evaluated: 0, triggered: 0, skipped: 0, failed: 0 };
  });
  const originalWrite = inner.write.bind(inner);
  inner.write = async (quotes, ids) => {
    calls.push('escribir');
    return originalWrite(quotes, ids);
  };
  const logger = recordingLogger();
  const sink = new EvaluatingQuoteSink(inner, { evaluate }, logger);
  return { inner, evaluate, calls, logger, sink };
}

describe('EvaluatingQuoteSink', () => {
  it('evalúa las alertas justo DESPUÉS de escribir las cotizaciones y devuelve lo escrito', async () => {
    const { sink, inner, evaluate, calls } = setup();

    const written = await sink.write([QUOTE], IDS);

    expect(written).toBe(1);
    expect(inner.symbols).toEqual(['AAPL']);
    expect(calls).toEqual(['escribir', 'evaluar']);
    expect(evaluate).toHaveBeenCalledWith([QUOTE], IDS);
  });

  it('si la escritura falla, no evalúa y el error sigue subiendo', async () => {
    const { sink, inner, evaluate } = setup();
    inner.write = async () => {
      throw new Error('Redis rechazó una escritura');
    };

    await expect(sink.write([QUOTE], IDS)).rejects.toThrow('Redis rechazó una escritura');

    expect(evaluate).not.toHaveBeenCalled();
  });

  it('un fallo del evaluador nunca hace fallar el job de cotizaciones', async () => {
    const { sink, evaluate, logger } = setup();
    evaluate.mockRejectedValueOnce(new Error('la BD se cayó'));

    await expect(sink.write([QUOTE], IDS)).resolves.toBe(1);

    expect(logger.text('warn')).toContain('No se pudieron evaluar las alertas');
    expect(logger.text('warn')).toContain('la BD se cayó');
  });
});
