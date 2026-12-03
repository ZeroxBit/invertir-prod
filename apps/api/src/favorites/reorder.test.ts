import { describe, expect, it } from 'vitest';

import { validateReorder } from './reorder';

describe('validateReorder', () => {
  const CURRENT = ['AAPL', 'MSFT', 'SPY'];

  it.each([
    [['AAPL', 'MSFT', 'SPY']],
    [['SPY', 'AAPL', 'MSFT']],
    [['MSFT', 'SPY', 'AAPL']],
    [['SPY', 'MSFT', 'AAPL']],
  ])('acepta cualquier permutación exacta (%j)', (requested) => {
    expect(validateReorder(CURRENT, requested)).toBeNull();
  });

  it('acepta una lista vacía si no hay favoritos', () => {
    expect(validateReorder([], [])).toBeNull();
  });

  it('acepta un único favorito', () => {
    expect(validateReorder(['AAPL'], ['AAPL'])).toBeNull();
  });

  it('rechaza si FALTA un favorito, y dice cuál', () => {
    const message = validateReorder(CURRENT, ['AAPL', 'SPY']);

    expect(message).toContain('Faltan: MSFT');
    expect(message).not.toContain('No son favoritos');
    expect(message).not.toContain('Repetidos');
  });

  it('rechaza si SOBRA un símbolo que no es favorito, y dice cuál', () => {
    const message = validateReorder(CURRENT, ['AAPL', 'MSFT', 'SPY', 'NVDA']);

    expect(message).toContain('No son favoritos: NVDA');
    expect(message).not.toContain('Faltan');
  });

  it('rechaza si se REPITE un símbolo, y dice cuál', () => {
    const message = validateReorder(CURRENT, ['AAPL', 'MSFT', 'SPY', 'AAPL']);

    expect(message).toContain('Repetidos: AAPL');
    expect(message).not.toContain('Faltan');
  });

  it('un símbolo repetido que tapa a otro que falta: avisa de las dos cosas', () => {
    // La lista tiene el mismo tamaño que los favoritos, pero no es una permutación.
    const message = validateReorder(CURRENT, ['AAPL', 'AAPL', 'SPY']);

    expect(message).toContain('Faltan: MSFT');
    expect(message).toContain('Repetidos: AAPL');
  });

  it('un símbolo ajeno que sustituye a uno que falta: avisa de las dos cosas', () => {
    const message = validateReorder(CURRENT, ['AAPL', 'NVDA', 'SPY']);

    expect(message).toContain('Faltan: MSFT');
    expect(message).toContain('No son favoritos: NVDA');
  });

  it('con una lista vacía y favoritos existentes, faltan todos', () => {
    expect(validateReorder(CURRENT, [])).toContain('Faltan: AAPL, MSFT, SPY');
  });

  it('sin favoritos, cualquier símbolo sobra', () => {
    expect(validateReorder([], ['AAPL'])).toContain('No son favoritos: AAPL');
  });

  it('el mensaje está en español y empieza explicando la regla', () => {
    expect(validateReorder(CURRENT, ['AAPL'])).toMatch(
      /^La lista debe contener exactamente tus favoritos actuales, cada uno una vez\. /,
    );
  });

  it('el orden de los problemas es: faltan, no son favoritos, repetidos', () => {
    const message = validateReorder(CURRENT, ['NVDA', 'NVDA']) as string;

    expect(message.indexOf('Faltan')).toBeLessThan(message.indexOf('No son favoritos'));
    expect(message.indexOf('No son favoritos')).toBeLessThan(message.indexOf('Repetidos'));
  });
});
