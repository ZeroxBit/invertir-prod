import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Coalescer } from './coalescer';

type Run = (reasons: string[]) => Promise<void>;

describe('Coalescer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('agrupa los avisos de la ventana en una sola ejecución con todos los motivos', async () => {
    const run = vi.fn<Run>(async () => undefined);
    const coalescer = new Coalescer(run, 2000);

    coalescer.trigger('a');
    await vi.advanceTimersByTimeAsync(1000);
    coalescer.trigger('b');
    coalescer.trigger('c');
    expect(run).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);

    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith(['a', 'b', 'c']);
  });

  it('los avisos fuera de la ventana provocan otra ejecución', async () => {
    const run = vi.fn<Run>(async () => undefined);
    const coalescer = new Coalescer(run, 2000);

    coalescer.trigger('a');
    await vi.advanceTimersByTimeAsync(2000);
    coalescer.trigger('b');
    await vi.advanceTimersByTimeAsync(2000);

    expect(run.mock.calls).toEqual([[['a']], [['b']]]);
  });

  it('nunca hay dos ejecuciones a la vez: lo que llega durante una espera su propia ventana', async () => {
    let release: () => void = () => undefined;
    const run = vi.fn<Run>(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const coalescer = new Coalescer(run, 2000);

    coalescer.trigger('a');
    await vi.advanceTimersByTimeAsync(2000);
    expect(run).toHaveBeenCalledTimes(1);

    coalescer.trigger('b'); // durante la ejecución
    await vi.advanceTimersByTimeAsync(5000);
    expect(run).toHaveBeenCalledTimes(1);

    release();
    await vi.advanceTimersByTimeAsync(2000);
    expect(run).toHaveBeenCalledTimes(2);
    expect(run.mock.calls[1]).toEqual([['b']]);
    release();
  });

  it('un error de run se pasa a onError y no rompe las siguientes ejecuciones', async () => {
    const onError = vi.fn();
    const run = vi.fn<Run>().mockRejectedValueOnce(new Error('fallo')).mockResolvedValue(undefined);
    const coalescer = new Coalescer(run, 100, onError);

    coalescer.trigger('a');
    await vi.advanceTimersByTimeAsync(100);
    coalescer.trigger('b');
    await vi.advanceTimersByTimeAsync(100);

    expect(onError).toHaveBeenCalledOnce();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('close cancela lo pendiente y espera a la ejecución en curso', async () => {
    const run = vi.fn<Run>(async () => undefined);
    const coalescer = new Coalescer(run, 2000);

    coalescer.trigger('a');
    await coalescer.close();
    coalescer.trigger('b');
    await vi.advanceTimersByTimeAsync(10_000);

    expect(run).not.toHaveBeenCalled();
  });
});
