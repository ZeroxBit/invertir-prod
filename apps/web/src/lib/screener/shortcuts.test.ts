import { parseScreenerParams, serializeScreenerParams } from '@invertir/shared';
import { describe, expect, it } from 'vitest';
import { screenerHref } from './href';
import { SCREENER_SHORTCUTS } from './shortcuts';

const byId = (id: string) => {
  const shortcut = SCREENER_SHORTCUTS.find((item) => item.id === id);
  if (!shortcut) throw new Error(`Falta el atajo ${id}`);
  return shortcut;
};

describe('atajos', () => {
  it('son cinco, con las etiquetas pedidas', () => {
    expect(SCREENER_SHORTCUTS.map((shortcut) => shortcut.label)).toEqual([
      'Sobreventa (RSI < 30)',
      'Sobrecompra (RSI > 70)',
      'Grandes empresas (> 200 mil M)',
      'Dividendo > 3 %',
      'Cerca de máximos (a menos del 5 %)',
    ]);
  });

  it.each([
    ['sobreventa', '/screener?rsi_max=30&orden=rsi&dir=asc&vista=tecnico'],
    ['sobrecompra', '/screener?rsi_min=70&orden=rsi&vista=tecnico'],
    ['grandes', '/screener?cap_min=200000'],
    ['dividendo', '/screener?div_min=3&orden=div&vista=fundamentales'],
    ['maximos', '/screener?maximo_min=-5&orden=maximo&vista=tecnico'],
  ])('«%s» se serializa con el serializador de shared', (id, href) => {
    expect(screenerHref(byId(id).query)).toBe(href);
  });

  it('la capitalización de «Grandes empresas» son 200 mil millones de dólares en la consulta', () => {
    expect(byId('grandes').query.ranges.marketCap).toEqual({ min: 200_000_000_000 });
  });

  it('«Cerca de máximos» filtra a menos del 5 % del máximo (la distancia es negativa) y ordena por ella', () => {
    const { query } = byId('maximos');

    expect(query.ranges.distanceFromHigh).toEqual({ min: -5 });
    expect(query.sort).toEqual({ field: 'distanceFromHigh', dir: 'desc' });
    expect(query.view).toBe('tecnico');
  });

  it('todas dan una URL que el analizador acepta sin errores y que vuelve igual', () => {
    for (const shortcut of SCREENER_SHORTCUTS) {
      const params = serializeScreenerParams(shortcut.query);
      const { query, errors } = parseScreenerParams(new URLSearchParams(params));

      expect(errors).toEqual([]);
      expect(serializeScreenerParams(query)).toBe(params);
    }
  });
});
