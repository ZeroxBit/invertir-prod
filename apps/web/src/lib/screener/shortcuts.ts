import {
  defaultScreenerQuery,
  getScreenerRangeField,
  type ScreenerQuery,
  type ScreenerRangeKey,
  type ScreenerSortKey,
  type ScreenerView,
} from '@invertir/shared';

/** Un atajo de un clic: una consulta ya hecha (filtros, vista y orden). */
export interface ScreenerShortcut {
  id: string;
  label: string;
  /** Qué hace, para el `title`. */
  title: string;
  query: ScreenerQuery;
}

/** Una consulta sin filtros salvo un rango, con la vista y el orden que mejor lo enseñan. */
function build(options: {
  range?: { key: ScreenerRangeKey; min?: number; max?: number };
  view?: ScreenerView;
  sort?: ScreenerSortKey;
  dir?: 'asc' | 'desc';
}): ScreenerQuery {
  const query = defaultScreenerQuery();
  const { range } = options;
  if (range) {
    // Los extremos van en las unidades de la URL (la capitalización, en millones) y la consulta, en las de la fila.
    const { urlFactor } = getScreenerRangeField(range.key);
    query.ranges[range.key] = {
      ...(range.min !== undefined ? { min: Math.round(range.min * urlFactor) } : {}),
      ...(range.max !== undefined ? { max: Math.round(range.max * urlFactor) } : {}),
    };
  }
  if (options.view) query.view = options.view;
  if (options.sort) {
    query.sort = {
      field: options.sort,
      dir: options.dir ?? 'desc',
    };
  }
  return query;
}

/**
 * Los atajos de la página. Cada uno REEMPLAZA los filtros actuales (no se suma a ellos) y deja la
 * vista y el orden que enseñan mejor el resultado. Se serializan con `serializeScreenerParams`, igual
 * que cualquier otra consulta.
 *
 * «Cerca de máximos» filtra por la distancia al máximo de 52 semanas (`maximo_min=-5`: a menos del 5 %,
 * porque la distancia es 0 o negativa) y ordena por esa misma distancia, de los más cercanos a los
 * más lejanos.
 */
export const SCREENER_SHORTCUTS: readonly ScreenerShortcut[] = [
  {
    id: 'sobreventa',
    label: 'Sobreventa (RSI < 30)',
    title: 'Valores con el RSI de 14 sesiones en 30 o menos, del más bajo al más alto',
    query: build({ range: { key: 'rsi', max: 30 }, view: 'tecnico', sort: 'rsi', dir: 'asc' }),
  },
  {
    id: 'sobrecompra',
    label: 'Sobrecompra (RSI > 70)',
    title: 'Valores con el RSI de 14 sesiones en 70 o más, del más alto al más bajo',
    query: build({ range: { key: 'rsi', min: 70 }, view: 'tecnico', sort: 'rsi', dir: 'desc' }),
  },
  {
    id: 'grandes',
    label: 'Grandes empresas (> 200 mil M)',
    title: 'Acciones con más de 200 mil millones de USD de capitalización',
    query: build({ range: { key: 'marketCap', min: 200_000 } }),
  },
  {
    id: 'dividendo',
    label: 'Dividendo > 3 %',
    title: 'Valores con un rendimiento por dividendo de 3 % o más',
    query: build({
      range: { key: 'dividendYield', min: 3 },
      view: 'fundamentales',
      sort: 'dividendYield',
      dir: 'desc',
    }),
  },
  {
    id: 'maximos',
    label: 'Cerca de máximos (a menos del 5 %)',
    title:
      'Valores a menos de un 5 % de su máximo de 52 semanas, de los más cercanos a los más lejanos',
    query: build({
      range: { key: 'distanceFromHigh', min: -5 },
      view: 'tecnico',
      sort: 'distanceFromHigh',
      dir: 'desc',
    }),
  },
];
