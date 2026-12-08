import { describe, expect, it } from 'vitest';
import { instrumentHref } from './links';

describe('instrumentHref', () => {
  it('apunta a la ficha del instrumento', () => {
    expect(instrumentHref('AAPL')).toBe('/instrumento/AAPL');
    expect(instrumentHref('BRK.B')).toBe('/instrumento/BRK.B');
    expect(instrumentHref('CSPX.L')).toBe('/instrumento/CSPX.L');
  });

  it('cambia la barra de los pares por un guion bajo', () => {
    expect(instrumentHref('EUR/USD')).toBe('/instrumento/EUR_USD');
  });

  it('apunta a una pestaña', () => {
    expect(instrumentHref('AAPL', 'grafico')).toBe('/instrumento/AAPL/grafico');
    expect(instrumentHref('EUR/USD', 'historicos')).toBe('/instrumento/EUR_USD/historicos');
    expect(instrumentHref('AAPL', 'tecnico')).toBe('/instrumento/AAPL/tecnico');
    expect(instrumentHref('EUR/USD', 'tecnico')).toBe('/instrumento/EUR_USD/tecnico');
    for (const tab of ['finanzas', 'ratios', 'resultados', 'perfil'] as const) {
      expect(instrumentHref('KO', tab)).toBe(`/instrumento/KO/${tab}`);
    }
  });
});
