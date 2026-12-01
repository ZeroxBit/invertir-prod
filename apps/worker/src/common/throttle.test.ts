import { describe, expect, it, vi } from 'vitest';

import { throttle } from './throttle';

describe('throttle', () => {
  it('ejecuta la primera llamada y descarta las siguientes dentro del intervalo', () => {
    let time = 1_000;
    const fn = vi.fn();
    const throttled = throttle(fn, 30_000, () => time);

    throttled('a');
    time += 29_999;
    throttled('b');
    time += 1;
    throttled('c');

    expect(fn.mock.calls).toEqual([['a'], ['c']]);
  });
});
