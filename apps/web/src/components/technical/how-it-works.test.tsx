// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { HowItWorks } from './how-it-works';

afterEach(cleanup);

describe('HowItWorks', () => {
  it('es un <details> "¿Cómo se calcula?" cerrado por defecto', () => {
    const { container } = render(<HowItWorks />);

    const details = container.querySelector('details');
    expect(details).not.toBeNull();
    expect(details?.open).toBe(false);
    expect(container.querySelector('summary')?.textContent).toBe('¿Cómo se calcula?');
  });

  it('resume las reglas del plan en lenguaje llano', () => {
    const { container } = render(<HowItWorks />);

    const text = container.textContent ?? '';
    for (const expected of [
      'RSI(14)',
      'MACD(12,26,9)',
      'ADX(14)',
      'ATR(14)',
      '5, 10, 20, 50, 100 y 200 periodos',
      '(compras − ventas) ÷ señales válidas',
      'Con 0.5 o más la señal es compra fuerte',
      'la penúltima, porque la última sigue en curso',
      'hasta 300 velas',
    ]) {
      expect(text).toContain(expected);
    }
    expect(screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent)).toEqual([
      'Medias móviles',
      'Osciladores',
      'Resumen',
      'Puntos pivote',
    ]);
  });
});
