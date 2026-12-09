import { describe, expect, it } from 'vitest';

import {
  SAVED_SCREEN_NAME_MAX,
  SAVED_SCREENS_MAX,
  SCREENER_DEFAULT_VIEW,
  SCREENER_FIELDS,
  SCREENER_LIST_MAX,
  SCREENER_LIST_VALUE_MAX_LENGTH,
  SCREENER_MAX_ROWS,
  SCREENER_PARAM_NAMES,
  SCREENER_PARAMS_MAX_LENGTH,
  SCREENER_RANGE_KEYS,
  SCREENER_SORT_ONLY_KEYS,
  SCREENER_TYPES,
  SCREENER_VIEWS,
  SMA_POSITIONS,
  activeScreenerKeys,
  compareScreenerRows,
  defaultScreenerQuery,
  getScreenerField,
  getScreenerRangeField,
  parseScreenerParams,
  screenerRangeIsActive,
  serializeScreenerParams,
  type ScreenerQuery,
  type ScreenerRangeField,
  type ScreenerRangeKey,
  type ScreenerSortKey,
  type ScreenerSortableRow,
} from './screener';

/** Analiza una cadena de consulta (sin «?»). */
function parse(text: string) {
  return parseScreenerParams(new URLSearchParams(text));
}

/** Una consulta por defecto con los cambios indicados. */
function queryWith(overrides: Partial<ScreenerQuery>): ScreenerQuery {
  return { ...defaultScreenerQuery(), ...overrides };
}

const rangeFields = SCREENER_FIELDS.filter(
  (field): field is ScreenerRangeField => field.filterable,
);

describe('constantes del filtro', () => {
  it('tienen los valores del plan', () => {
    expect(SCREENER_MAX_ROWS).toBe(500);
    expect(SAVED_SCREENS_MAX).toBe(20);
    expect(SAVED_SCREEN_NAME_MAX).toBe(60);
    expect(SCREENER_LIST_MAX).toBe(20);
    expect(SCREENER_PARAMS_MAX_LENGTH).toBe(2000);
    expect(SCREENER_LIST_VALUE_MAX_LENGTH).toBe(100);
  });

  it('el universo son acciones y ETF, y las vistas y medias son las acordadas', () => {
    expect(SCREENER_TYPES).toEqual(['stock', 'etf']);
    expect(SMA_POSITIONS).toEqual(['above', 'below']);
    expect(SCREENER_VIEWS).toEqual(['resumen', 'fundamentales', 'tecnico', 'rendimiento']);
    expect(SCREENER_DEFAULT_VIEW).toBe('resumen');
  });
});

describe('SCREENER_FIELDS', () => {
  it('tiene los diez campos de rango y los tres solo ordenables, en ese orden', () => {
    expect(SCREENER_FIELDS.map((field) => field.key)).toEqual([
      'marketCap',
      'pe',
      'dividendYield',
      'changePercent',
      'rsi',
      'volume',
      'perf1m',
      'perf3m',
      'perf1y',
      'distanceFromHigh',
      'symbol',
      'name',
      'price',
    ]);
    expect(SCREENER_RANGE_KEYS).toHaveLength(10);
    expect(SCREENER_SORT_ONLY_KEYS).toEqual(['symbol', 'name', 'price']);
  });

  it('los nombres de la URL son los acordados', () => {
    const params = Object.fromEntries(SCREENER_FIELDS.map((field) => [field.key, field.param]));
    expect(params).toEqual({
      marketCap: 'cap',
      pe: 'pe',
      dividendYield: 'div',
      changePercent: 'cambio',
      rsi: 'rsi',
      volume: 'vol',
      perf1m: 'r1m',
      perf3m: 'r3m',
      perf1y: 'r1a',
      distanceFromHigh: 'maximo',
      symbol: 'simbolo',
      name: 'nombre',
      price: 'precio',
    });
  });

  it('las etiquetas son las acordadas', () => {
    const labels = Object.fromEntries(SCREENER_FIELDS.map((field) => [field.key, field.label]));
    expect(labels).toEqual({
      marketCap: 'Capitalización',
      pe: 'P/E',
      dividendYield: 'Rend. por dividendo',
      changePercent: 'Cambio % del día',
      rsi: 'RSI (14)',
      volume: 'Volumen',
      perf1m: '1 mes',
      perf3m: '3 meses',
      perf1y: '1 año',
      distanceFromHigh: 'Desde el máximo de 52 semanas',
      symbol: 'Símbolo',
      name: 'Nombre',
      price: 'Precio',
    });
  });

  it('las claves y los nombres de la URL no se repiten ni chocan con los demás parámetros', () => {
    const keys = SCREENER_FIELDS.map((field) => field.key);
    const params = SCREENER_FIELDS.map((field) => field.param);
    expect(new Set(keys).size).toBe(keys.length);
    expect(new Set(params).size).toBe(params.length);
    const reserved = new Set<string>(Object.values(SCREENER_PARAM_NAMES));
    for (const param of params) {
      expect(reserved.has(param)).toBe(false);
      expect(param).toMatch(/^[a-z0-9]+$/);
    }
  });

  it('los de rango se filtran y se ordenan; los demás solo se ordenan', () => {
    for (const field of SCREENER_FIELDS) {
      expect(field.sortable).toBe(true);
      expect(field.filterable).toBe((SCREENER_RANGE_KEYS as readonly string[]).includes(field.key));
    }
  });

  it('los límites de los campos de rango son los acordados (en las unidades de la URL)', () => {
    const limits = Object.fromEntries(
      rangeFields.map((field) => [field.key, [field.min, field.max]]),
    );
    expect(limits.pe).toEqual([0, 10_000]);
    expect(limits.dividendYield).toEqual([0, 100]);
    expect(limits.rsi).toEqual([0, 100]);
    // Siempre entre -100 (el precio a cero) y 0 (en el máximo).
    expect(limits.distanceFromHigh).toEqual([-100, 0]);
    expect(limits.volume![0]).toBe(0);
    expect(limits.marketCap![0]).toBe(0);
    for (const field of rangeFields) {
      expect(field.min).toBeLessThan(field.max);
      expect(Number.isFinite(field.max)).toBe(true);
    }
  });

  it('la capitalización va en millones en la URL y el volumen es entero', () => {
    expect(getScreenerRangeField('marketCap').urlFactor).toBe(1_000_000);
    expect(getScreenerRangeField('volume').integer).toBe(true);
    for (const field of rangeFields) {
      if (field.key !== 'marketCap') expect(field.urlFactor).toBe(1);
      if (field.key !== 'volume') expect(field.integer).toBe(false);
    }
  });

  it('el texto se ordena de la A a la Z por defecto y lo demás, de mayor a menor', () => {
    for (const field of SCREENER_FIELDS) {
      expect(field.defaultDirection).toBe(field.unit === 'text' ? 'asc' : 'desc');
    }
  });

  it('getScreenerField encuentra cada campo y getScreenerRangeField rechaza los solo ordenables', () => {
    for (const field of SCREENER_FIELDS) expect(getScreenerField(field.key)).toBe(field);
    expect(() => getScreenerRangeField('symbol' as ScreenerRangeKey)).toThrow(/no tiene filtro/);
    expect(() => getScreenerField('nope' as ScreenerSortKey)).toThrow(/desconocido/);
  });
});

describe('defaultScreenerQuery', () => {
  it('no tiene filtros y ordena por capitalización de mayor a menor', () => {
    expect(defaultScreenerQuery()).toEqual({
      types: [],
      exchanges: [],
      industries: [],
      ranges: {},
      mine: false,
      sort: { field: 'marketCap', dir: 'desc' },
    });
  });

  it('devuelve un objeto nuevo cada vez', () => {
    const a = defaultScreenerQuery();
    a.types.push('etf');
    a.sort.dir = 'asc';
    expect(defaultScreenerQuery().types).toEqual([]);
    expect(defaultScreenerQuery().sort.dir).toBe('desc');
  });
});

describe('parseScreenerParams: sin parámetros', () => {
  it('da la consulta por defecto y ningún error', () => {
    expect(parse('')).toEqual({ query: defaultScreenerQuery(), errors: [] });
    expect(parseScreenerParams({})).toEqual({ query: defaultScreenerQuery(), errors: [] });
  });
});

describe('parseScreenerParams: rangos', () => {
  it('lee el mínimo, el máximo o los dos de cada campo', () => {
    const { query, errors } = parse('pe_min=5&pe_max=25&rsi_max=30&div_min=2.5');
    expect(errors).toEqual([]);
    expect(query.ranges).toEqual({
      pe: { min: 5, max: 25 },
      rsi: { max: 30 },
      dividendYield: { min: 2.5 },
    });
  });

  it('los porcentajes van en porcentaje, sin convertir: 2.5 es 2,5 %', () => {
    const { query } = parse(
      'div_min=2.5&cambio_min=-3&cambio_max=7.25&r1m_min=10&r3m_max=-5&r1a_min=100',
    );
    expect(query.ranges.dividendYield).toEqual({ min: 2.5 });
    expect(query.ranges.changePercent).toEqual({ min: -3, max: 7.25 });
    expect(query.ranges.perf1m).toEqual({ min: 10 });
    expect(query.ranges.perf3m).toEqual({ max: -5 });
    expect(query.ranges.perf1y).toEqual({ min: 100 });
  });

  it('la capitalización llega en millones de USD y sale en USD', () => {
    expect(parse('cap_min=10000').query.ranges.marketCap).toEqual({ min: 10_000_000_000 });
    expect(parse('cap_max=500').query.ranges.marketCap).toEqual({ max: 500_000_000 });
    expect(parse('cap_min=0.5&cap_max=2.25').query.ranges.marketCap).toEqual({
      min: 500_000,
      max: 2_250_000,
    });
    expect(parse('cap_min=1234.567').query.ranges.marketCap).toEqual({ min: 1_234_567_000 });
    expect(parse('cap_min=0').query.ranges.marketCap).toEqual({ min: 0 });
  });

  it('el volumen es un entero en acciones', () => {
    expect(parse('vol_min=1000000').query.ranges.volume).toEqual({ min: 1_000_000 });
    const decimal = parse('vol_min=1.5');
    expect(decimal.query.ranges.volume).toBeUndefined();
    expect(decimal.errors).toEqual(['«vol_min»: «1.5» debe ser un número entero.']);
  });

  it('acepta los extremos exactos de los límites', () => {
    for (const field of rangeFields) {
      const { query, errors } = parse(
        `${field.param}_min=${field.min}&${field.param}_max=${field.max}`,
      );
      expect(errors).toEqual([]);
      expect(query.ranges[field.key]).toEqual({
        min: field.min * field.urlFactor,
        max: field.max * field.urlFactor,
      });
    }
  });

  it.each(rangeFields.map((field) => [field.key, field] as const))(
    '%s: rechaza lo que se sale de los límites, con el parámetro y el motivo',
    (_key, field) => {
      const below = field.min - 1;
      const above = field.max + 1;
      for (const [suffix, value] of [
        ['min', below],
        ['max', above],
        ['min', above],
        ['max', below],
      ] as const) {
        const name = `${field.param}_${suffix}`;
        const { query, errors } = parse(`${name}=${value}`);
        expect(query.ranges[field.key]).toBeUndefined();
        expect(errors).toHaveLength(1);
        expect(errors[0]).toContain(`«${name}»`);
        expect(errors[0]).toContain('fuera de los límites');
        expect(errors[0]).toContain(`de ${field.min} a ${field.max}`);
      }
    },
  );

  it.each([
    ['abc', 'no es un número'],
    ['1,5', 'no es un número'],
    ['1 5', 'no es un número'],
    ['Infinity', 'no es un número'],
    ['-Infinity', 'no es un número'],
    ['NaN', 'no es un número'],
    ['0x10', 'no es un número'],
    ['--5', 'no es un número'],
    ['5%', 'no es un número'],
    ['1e999', 'no es un número finito'],
    ['', 'está vacío'],
    ['   ', 'está vacío'],
  ])('rechaza el valor %j', (value, reason) => {
    const { query, errors } = parse(`pe_min=${encodeURIComponent(value)}`);
    expect(query.ranges.pe).toBeUndefined();
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('«pe_min»');
    expect(errors[0]).toContain(reason);
  });

  it('acepta las formas habituales de escribir un número y las normaliza', () => {
    expect(parse('pe_min=05').query.ranges.pe).toEqual({ min: 5 });
    expect(parse('pe_min=5.').query.ranges.pe).toEqual({ min: 5 });
    expect(parse('pe_min=.5').query.ranges.pe).toEqual({ min: 0.5 });
    expect(parse('pe_min=2.50').query.ranges.pe).toEqual({ min: 2.5 });
    expect(parse('pe_min=1e2').query.ranges.pe).toEqual({ min: 100 });
    expect(parse('pe_min=%20%207%20').query.ranges.pe).toEqual({ min: 7 });
    expect(parse('cambio_min=-0').query.ranges.changePercent).toEqual({ min: 0 });
    expect(Object.is(parse('cambio_min=-0').query.ranges.changePercent!.min, -0)).toBe(false);
  });

  it('con el mínimo mayor que el máximo ignora el rango entero y avisa', () => {
    const { query, errors } = parse('pe_min=30&pe_max=10&rsi_min=10');
    expect(query.ranges).toEqual({ rsi: { min: 10 } });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('«pe_min»');
    expect(errors[0]).toContain('mayor que el máximo');
    expect(parse('pe_min=10&pe_max=10').query.ranges.pe).toEqual({ min: 10, max: 10 });
  });

  it('el mínimo mayor que el máximo se compara ya en las unidades de la fila', () => {
    const { query, errors } = parse('cap_min=2&cap_max=1');
    expect(query.ranges.marketCap).toBeUndefined();
    expect(errors).toHaveLength(1);
  });

  it('si un extremo es inválido, se conserva el otro', () => {
    const { query, errors } = parse('pe_min=abc&pe_max=20');
    expect(query.ranges.pe).toEqual({ max: 20 });
    expect(errors).toHaveLength(1);
  });

  it('un extremo repetido se ignora entero', () => {
    const { query, errors } = parse('pe_min=5&pe_min=6&pe_max=20');
    expect(query.ranges.pe).toEqual({ max: 20 });
    expect(errors).toEqual(['«pe_min»: se repite 2 veces y solo admite un valor.']);
  });

  it('no admite el nombre del campo sin _min ni _max, ni rangos de los solo ordenables', () => {
    for (const name of ['pe', 'cap', 'maximo', 'precio_min', 'simbolo_max', 'nombre_min']) {
      const { query, errors } = parse(`${name}=5`);
      expect(query).toEqual(defaultScreenerQuery());
      expect(errors).toEqual([`«${name}»: parámetro desconocido.`]);
    }
  });
});

describe('parseScreenerParams: listas', () => {
  it('lee las listas como parámetros repetidos', () => {
    const { query, errors } = parse('bolsa=NYSE&bolsa=NASDAQ&industria=Banks&industria=Software');
    expect(errors).toEqual([]);
    expect(query.exchanges).toEqual(['NASDAQ', 'NYSE']);
    expect(query.industries).toEqual(['Banks', 'Software']);
  });

  it('las comas forman parte del valor: no separan elementos', () => {
    const { query, errors } = parse(
      `industria=${encodeURIComponent('Hotels, Restaurants & Leisure')}&industria=Banks`,
    );
    expect(errors).toEqual([]);
    expect(query.industries).toEqual(['Banks', 'Hotels, Restaurants & Leisure']);
    const csv = parse('bolsa=NYSE,NASDAQ');
    expect(csv.query.exchanges).toEqual(['NYSE,NASDAQ']);
  });

  it('recorta los espacios y quita los repetidos', () => {
    const { query, errors } = parse(
      'bolsa=%20NYSE%20&bolsa=NYSE&bolsa=NASDAQ&bolsa=%20%20NASDAQ&industria=Banks&industria=Banks',
    );
    expect(errors).toEqual([]);
    expect(query.exchanges).toEqual(['NASDAQ', 'NYSE']);
    expect(query.industries).toEqual(['Banks']);
  });

  it('distingue mayúsculas: son valores distintos', () => {
    expect(parse('bolsa=nyse&bolsa=NYSE').query.exchanges).toEqual(['NYSE', 'nyse']);
  });

  it('el orden de la lista es el alfabético, sea cual sea el de la URL', () => {
    const a = parse('industria=C&industria=A&industria=B').query.industries;
    const b = parse('industria=B&industria=C&industria=A').query.industries;
    expect(a).toEqual(['A', 'B', 'C']);
    expect(b).toEqual(a);
  });

  it('acepta un valor vacío solo como error: lo ignora y conserva los demás', () => {
    const { query, errors } = parse('bolsa=&bolsa=NYSE&bolsa=%20%20');
    expect(query.exchanges).toEqual(['NYSE']);
    expect(errors).toEqual(['«bolsa»: hay un valor vacío.', '«bolsa»: hay un valor vacío.']);
  });

  it('un valor de más de 100 caracteres se ignora; con 100 exactos vale', () => {
    const long = 'x'.repeat(101);
    const exact = 'y'.repeat(100);
    const { query, errors } = parse(`industria=${long}&industria=${exact}&industria=Banks`);
    expect(query.industries).toEqual(['Banks', exact]);
    expect(errors).toEqual(['«industria»: un valor tiene 101 caracteres y el máximo es 100.']);
  });

  it('el límite de 100 se mide después de recortar los espacios', () => {
    const padded = ` ${'z'.repeat(100)} `;
    const { query, errors } = parse(`industria=${encodeURIComponent(padded)}`);
    expect(errors).toEqual([]);
    expect(query.industries).toEqual(['z'.repeat(100)]);
  });

  it('una lista de más de 20 valores se ignora entera; con 20 vale', () => {
    const many = (count: number) =>
      Array.from({ length: count }, (_, i) => `bolsa=B${String(i).padStart(2, '0')}`).join('&');
    const tooMany = parse(many(21));
    expect(tooMany.query.exchanges).toEqual([]);
    expect(tooMany.errors).toEqual([
      '«bolsa»: hay 21 valores y el máximo es 20; se ignora la lista.',
    ]);

    const exact = parse(many(20));
    expect(exact.errors).toEqual([]);
    expect(exact.query.exchanges).toHaveLength(20);
  });

  it('el límite de 20 cuenta valores distintos', () => {
    const repeated = Array.from({ length: 30 }, () => 'bolsa=NYSE').join('&');
    const { query, errors } = parse(repeated);
    expect(errors).toEqual([]);
    expect(query.exchanges).toEqual(['NYSE']);
  });

  it('el valor puede llevar caracteres especiales', () => {
    const values = ['A&B', 'x=y', '100%', 'a+b', 'Ñandú', '日本', '#1', 'a/b?c'];
    const text = values.map((value) => `industria=${encodeURIComponent(value)}`).join('&');
    const { query, errors } = parse(text);
    expect(errors).toEqual([]);
    expect(query.industries).toEqual([...values].sort());
  });
});

describe('parseScreenerParams: tipo', () => {
  it('traduce accion y etf', () => {
    expect(parse('tipo=accion').query.types).toEqual(['stock']);
    expect(parse('tipo=etf').query.types).toEqual(['etf']);
  });

  it('los dos tipos a la vez son lo mismo que ninguno', () => {
    expect(parse('tipo=accion&tipo=etf').query.types).toEqual([]);
    expect(parse('tipo=etf&tipo=accion&tipo=etf').query.types).toEqual([]);
  });

  it('quita los repetidos y recorta los espacios', () => {
    const { query, errors } = parse('tipo=accion&tipo=%20accion%20');
    expect(errors).toEqual([]);
    expect(query.types).toEqual(['stock']);
  });

  it('un valor desconocido se ignora y avisa, sin afectar a los válidos', () => {
    const { query, errors } = parse('tipo=bono&tipo=etf');
    expect(query.types).toEqual(['etf']);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('«tipo»');
    expect(errors[0]).toContain('«bono»');
    expect(errors[0]).toContain('«accion»');
  });

  it('con solo valores desconocidos no filtra por tipo', () => {
    const { query, errors } = parse('tipo=stock');
    expect(query.types).toEqual([]);
    expect(errors).toHaveLength(1);
  });

  it('distingue mayúsculas: ACCION no es válido', () => {
    expect(parse('tipo=ACCION').errors).toHaveLength(1);
  });
});

describe('parseScreenerParams: medias, mis valores, orden y vista', () => {
  it('sma50 y sma200 aceptan encima y debajo', () => {
    expect(parse('sma50=encima&sma200=debajo').query).toMatchObject({
      sma50: 'above',
      sma200: 'below',
    });
    expect(parse('sma50=debajo').query.sma200).toBeUndefined();
  });

  it('rechaza otros valores de las medias, y también lo vacío', () => {
    for (const value of ['above', 'sobre', 'ENCIMA', '']) {
      const { query, errors } = parse(`sma50=${value}`);
      expect(query.sma50).toBeUndefined();
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain('«sma50»');
    }
  });

  it('ver=mios activa «Mis valores» y cualquier otro valor es un error', () => {
    expect(parse('ver=mios').query.mine).toBe(true);
    expect(parse('').query.mine).toBe(false);
    for (const value of ['todos', 'true', '1', '']) {
      const { query, errors } = parse(`ver=${value}`);
      expect(query.mine).toBe(false);
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain('«ver»');
    }
  });

  it('orden acepta el nombre en la URL de cada campo ordenable y dir, asc o desc', () => {
    for (const field of SCREENER_FIELDS) {
      const asc = parse(`orden=${field.param}&dir=asc`);
      expect(asc.errors).toEqual([]);
      expect(asc.query.sort).toEqual({ field: field.key, dir: 'asc' });
      const desc = parse(`orden=${field.param}&dir=desc`);
      expect(desc.query.sort).toEqual({ field: field.key, dir: 'desc' });
    }
  });

  it('sin dir, ordena en la dirección por defecto del campo', () => {
    expect(parse('orden=nombre').query.sort).toEqual({ field: 'name', dir: 'asc' });
    expect(parse('orden=simbolo').query.sort).toEqual({ field: 'symbol', dir: 'asc' });
    expect(parse('orden=pe').query.sort).toEqual({ field: 'pe', dir: 'desc' });
    expect(parse('orden=maximo').query.sort).toEqual({ field: 'distanceFromHigh', dir: 'desc' });
  });

  it('dir sin orden cambia la dirección de la capitalización', () => {
    expect(parse('dir=asc').query.sort).toEqual({ field: 'marketCap', dir: 'asc' });
    expect(parse('dir=desc').query.sort).toEqual({ field: 'marketCap', dir: 'desc' });
  });

  it('un orden o una dirección inválidos se ignoran y avisan', () => {
    const order = parse('orden=beneficio&dir=asc');
    expect(order.query.sort).toEqual({ field: 'marketCap', dir: 'asc' });
    expect(order.errors).toHaveLength(1);
    expect(order.errors[0]).toContain('«orden»');
    expect(order.errors[0]).toContain('«cap»');

    const dir = parse('orden=nombre&dir=arriba');
    expect(dir.query.sort).toEqual({ field: 'name', dir: 'asc' });
    expect(dir.errors).toHaveLength(1);
    expect(dir.errors[0]).toContain('«dir»');

    expect(parse('orden=marketCap').errors).toHaveLength(1);
  });

  it('vista acepta las cuatro; resumen, la de por defecto, queda sin definir', () => {
    expect(parse('vista=tecnico').query.view).toBe('tecnico');
    expect(parse('vista=fundamentales').query.view).toBe('fundamentales');
    expect(parse('vista=rendimiento').query.view).toBe('rendimiento');
    expect(parse('vista=resumen').query.view).toBeUndefined();
    expect(parse('vista=resumen').errors).toEqual([]);
    const invalid = parse('vista=grafico');
    expect(invalid.query.view).toBeUndefined();
    expect(invalid.errors).toHaveLength(1);
    expect(invalid.errors[0]).toContain('«vista»');
  });

  it('no usa nombres heredados del objeto (por ejemplo, constructor o toString)', () => {
    for (const name of ['sma50', 'orden', 'dir', 'vista', 'ver']) {
      for (const value of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
        const { errors } = parse(`${name}=${value}`);
        expect(errors).toHaveLength(1);
      }
    }
    expect(parse('tipo=constructor').errors).toHaveLength(1);
  });
});

describe('parseScreenerParams: desconocidos y repetidos', () => {
  it('un parámetro desconocido se ignora y avisa, y el resto sigue valiendo', () => {
    const { query, errors } = parse('pe_max=20&color=rojo&tipo=etf');
    expect(query.ranges.pe).toEqual({ max: 20 });
    expect(query.types).toEqual(['etf']);
    expect(errors).toEqual(['«color»: parámetro desconocido.']);
  });

  it('avisa de cada parámetro desconocido, una vez aunque se repita', () => {
    const { errors } = parse('a=1&b=2&a=3&__proto__=x');
    expect(errors).toEqual([
      '«a»: parámetro desconocido.',
      '«b»: parámetro desconocido.',
      '«__proto__»: parámetro desconocido.',
    ]);
  });

  it('los parámetros de valor único repetidos se ignoran enteros', () => {
    for (const name of ['sma50', 'sma200', 'ver', 'orden', 'dir', 'vista']) {
      const { query, errors } = parse(`${name}=mios&${name}=mios`);
      expect(query).toEqual(defaultScreenerQuery());
      expect(errors).toEqual([`«${name}»: se repite 2 veces y solo admite un valor.`]);
    }
    const two = parse('sma50=encima&sma50=debajo&orden=nombre&dir=asc&dir=desc');
    expect(two.query.sma50).toBeUndefined();
    expect(two.query.sort).toEqual({ field: 'name', dir: 'asc' });
    expect(two.errors).toHaveLength(2);
  });

  it('los parámetros que no distinguen mayúsculas no existen: PE_MIN es desconocido', () => {
    expect(parse('PE_MIN=5').errors).toEqual(['«PE_MIN»: parámetro desconocido.']);
  });

  it('con muchos errores, avisa de todos', () => {
    const { errors } = parse(
      'pe_min=x&rsi_max=500&tipo=z&sma50=q&ver=no&orden=zz&dir=zz&vista=zz&nada=1',
    );
    expect(errors).toHaveLength(9);
    for (const name of [
      'pe_min',
      'rsi_max',
      'tipo',
      'sma50',
      'ver',
      'orden',
      'dir',
      'vista',
      'nada',
    ]) {
      expect(errors.some((error) => error.startsWith(`«${name}»`))).toBe(true);
    }
  });

  it('todos los mensajes van en español y dicen qué parámetro y por qué', () => {
    const { errors } = parse(
      'pe_min=x&rsi_max=500&tipo=z&bolsa=&sma50=q&nada=1&cap_min=2&cap_max=1',
    );
    for (const error of errors) {
      expect(error).toMatch(/^«[^»]+»: .+\.$/);
    }
  });
});

describe('parseScreenerParams: entrada como objeto', () => {
  it('acepta valores de texto, listas y undefined', () => {
    const { query, errors } = parseScreenerParams({
      tipo: ['accion'],
      bolsa: ['NYSE', 'NASDAQ'],
      industria: 'Banks',
      pe_max: '20',
      ver: undefined,
      sma50: 'encima',
    });
    expect(errors).toEqual([]);
    expect(query.types).toEqual(['stock']);
    expect(query.exchanges).toEqual(['NASDAQ', 'NYSE']);
    expect(query.industries).toEqual(['Banks']);
    expect(query.ranges.pe).toEqual({ max: 20 });
    expect(query.sma50).toBe('above');
    expect(query.mine).toBe(false);
  });

  it('un valor de texto repetido en un objeto es una lista de varios', () => {
    const { query, errors } = parseScreenerParams({ pe_min: ['1', '2'] });
    expect(query.ranges.pe).toBeUndefined();
    expect(errors).toEqual(['«pe_min»: se repite 2 veces y solo admite un valor.']);
  });

  it('da el mismo resultado que URLSearchParams', () => {
    const text =
      'tipo=etf&bolsa=LSE&industria=A%2C%20B&cap_min=100&orden=precio&dir=asc&vista=tecnico';
    const fromUrl = parse(text);
    const fromObject = parseScreenerParams({
      tipo: 'etf',
      bolsa: 'LSE',
      industria: 'A, B',
      cap_min: '100',
      orden: 'precio',
      dir: 'asc',
      vista: 'tecnico',
    });
    expect(fromObject).toEqual(fromUrl);
  });

  it('un valor que no es texto (lo que puede dar un servidor con a[b]=1) es un error', () => {
    const weird = { pe_min: { x: '1' }, bolsa: [1, 2] } as unknown as Record<string, string>;
    const { query, errors } = parseScreenerParams(weird);
    expect(query).toEqual(defaultScreenerQuery());
    expect(errors).toEqual(['«pe_min»: el valor no es texto.', '«bolsa»: el valor no es texto.']);
  });

  it('un nombre como __proto__ no contamina nada', () => {
    const input = JSON.parse('{"__proto__": "x", "constructor": "y"}') as Record<string, string>;
    const { query, errors } = parseScreenerParams(input);
    expect(query).toEqual(defaultScreenerQuery());
    expect(errors).toHaveLength(2);
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });
});

describe('serializeScreenerParams', () => {
  it('la consulta por defecto da el texto vacío', () => {
    expect(serializeScreenerParams(defaultScreenerQuery())).toBe('');
  });

  it('omite lo que está por defecto', () => {
    expect(serializeScreenerParams(queryWith({ sort: { field: 'marketCap', dir: 'desc' } }))).toBe(
      '',
    );
    expect(serializeScreenerParams(queryWith({ view: 'resumen' }))).toBe('');
    expect(serializeScreenerParams(queryWith({ mine: false, types: [] }))).toBe('');
    expect(serializeScreenerParams(queryWith({ types: ['stock', 'etf'] }))).toBe('');
    expect(serializeScreenerParams(queryWith({ ranges: { pe: {} } }))).toBe('');
    expect(serializeScreenerParams(queryWith({ sort: { field: 'name', dir: 'asc' } }))).toBe(
      'orden=nombre',
    );
    expect(serializeScreenerParams(queryWith({ sort: { field: 'pe', dir: 'desc' } }))).toBe(
      'orden=pe',
    );
  });

  it('escribe la dirección solo si no es la del campo', () => {
    expect(serializeScreenerParams(queryWith({ sort: { field: 'marketCap', dir: 'asc' } }))).toBe(
      'dir=asc',
    );
    expect(serializeScreenerParams(queryWith({ sort: { field: 'name', dir: 'desc' } }))).toBe(
      'orden=nombre&dir=desc',
    );
    expect(serializeScreenerParams(queryWith({ sort: { field: 'pe', dir: 'asc' } }))).toBe(
      'orden=pe&dir=asc',
    );
  });

  it('el orden de los parámetros es fijo', () => {
    const query: ScreenerQuery = {
      types: ['stock'],
      exchanges: ['NYSE'],
      industries: ['Banks'],
      ranges: {
        perf1y: { max: 80 },
        marketCap: { min: 10_000_000_000, max: 50_000_000_000 },
        pe: { min: 5 },
      },
      sma50: 'above',
      sma200: 'below',
      mine: true,
      sort: { field: 'perf1m', dir: 'asc' },
      view: 'tecnico',
    };
    expect(serializeScreenerParams(query)).toBe(
      'tipo=accion&bolsa=NYSE&industria=Banks&cap_min=10000&cap_max=50000&pe_min=5&r1a_max=80' +
        '&sma50=encima&sma200=debajo&ver=mios&orden=r1m&dir=asc&vista=tecnico',
    );
  });

  it('la capitalización sale en millones de USD', () => {
    const text = (min?: number, max?: number) =>
      serializeScreenerParams(queryWith({ ranges: { marketCap: { min, max } } }));
    expect(text(10_000_000_000)).toBe('cap_min=10000');
    expect(text(undefined, 500_000_000)).toBe('cap_max=500');
    expect(text(500_000)).toBe('cap_min=0.5');
    expect(text(1_234_567_000)).toBe('cap_min=1234.567');
    expect(text(0)).toBe('cap_min=0');
  });

  it('los números salen sin ceros sobrantes y sin -0', () => {
    const text = (range: { min?: number; max?: number }) =>
      serializeScreenerParams(queryWith({ ranges: { dividendYield: range } }));
    expect(text({ min: 2.5 })).toBe('div_min=2.5');
    expect(text({ min: 2.0 })).toBe('div_min=2');
    expect(text({ min: 10, max: 20.1 })).toBe('div_min=10&div_max=20.1');
    expect(text({ min: -0 })).toBe('div_min=0');
    expect(serializeScreenerParams(queryWith({ ranges: { changePercent: { min: -3.75 } } }))).toBe(
      'cambio_min=-3.75',
    );
  });

  it('ignora los extremos que no son números finitos', () => {
    const query = queryWith({ ranges: { pe: { min: Number.NaN, max: Number.POSITIVE_INFINITY } } });
    expect(serializeScreenerParams(query)).toBe('');
  });

  it('codifica los valores de las listas y las ordena sin repetidos', () => {
    const query = queryWith({
      industries: ['Hotels, Restaurants & Leisure', 'Banks', 'Banks', ' Banks ', ''],
      exchanges: ['NYSE', 'NASDAQ'],
    });
    expect(serializeScreenerParams(query)).toBe(
      'bolsa=NASDAQ&bolsa=NYSE&industria=Banks&industria=Hotels%2C%20Restaurants%20%26%20Leisure',
    );
  });

  it('dos consultas equivalentes dan el mismo texto', () => {
    const a = queryWith({
      types: ['etf', 'stock', 'etf'],
      exchanges: ['NYSE', 'NASDAQ', 'NYSE'],
      industries: ['B', 'A'],
      ranges: { pe: { max: 20, min: 5 }, rsi: { min: 30 } },
      sort: { field: 'marketCap', dir: 'desc' },
      view: 'resumen',
    });
    const b = queryWith({
      exchanges: ['NASDAQ', 'NYSE'],
      industries: ['A', 'B'],
      ranges: { rsi: { min: 30 }, pe: { min: 5, max: 20 } },
    });
    expect(serializeScreenerParams(a)).toBe(serializeScreenerParams(b));
  });

  it('el texto se puede leer con URLSearchParams y da los mismos valores', () => {
    const text = serializeScreenerParams(
      queryWith({ industries: ['Hotels, Restaurants & Leisure', 'a+b', '100%'] }),
    );
    expect(new URLSearchParams(text).getAll('industria')).toEqual([
      '100%',
      'Hotels, Restaurants & Leisure',
      'a+b',
    ]);
  });
});

/** Generador pseudoaleatorio determinista (mulberry32). */
function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const INDUSTRIES = [
  'Banks',
  'Software',
  'Hotels, Restaurants & Leisure',
  'Oil & Gas; Midstream',
  'Semiconductors',
  "Women's Apparel",
  'Biotechnology (Large)',
  'Ñandú 100% + más',
];
const EXCHANGES = ['NYSE', 'NASDAQ', 'NYSE ARCA', 'LSE', 'NASDAQ NMS - GLOBAL MARKET'];

/** Una consulta ya canónica y válida, construida al azar. */
function randomQuery(next: () => number): ScreenerQuery {
  const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]!;
  const subset = <T extends string>(items: readonly T[], max: number): T[] => {
    const chosen = new Set<T>();
    const count = Math.floor(next() * (max + 1));
    for (let i = 0; i < count; i++) chosen.add(pick(items));
    return [...chosen].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  };

  const query = defaultScreenerQuery();
  const typeChoice = Math.floor(next() * 3);
  query.types = typeChoice === 0 ? [] : typeChoice === 1 ? ['stock'] : ['etf'];
  query.exchanges = subset(EXCHANGES, 3);
  query.industries = subset(INDUSTRIES, 4);

  for (const field of rangeFields) {
    if (next() < 0.55) continue;
    const decimals = field.integer ? 0 : Math.floor(next() * 3);
    const value = () => {
      const span = Math.min(field.max, field.min + 1000) - field.min;
      const raw = field.min + next() * span;
      return Number(raw.toFixed(decimals));
    };
    const a = value();
    const b = value();
    const kind = Math.floor(next() * 3);
    const low = Math.min(a, b);
    const high = Math.max(a, b);
    const range = kind === 0 ? { min: low } : kind === 1 ? { max: high } : { min: low, max: high };
    query.ranges[field.key] = {
      ...(range.min !== undefined ? { min: Math.round(range.min * field.urlFactor) } : {}),
      ...('max' in range && range.max !== undefined
        ? { max: Math.round(range.max * field.urlFactor) }
        : {}),
    };
  }

  if (next() < 0.4) query.sma50 = pick(SMA_POSITIONS);
  if (next() < 0.4) query.sma200 = pick(SMA_POSITIONS);
  query.mine = next() < 0.3;
  query.sort = {
    field: pick(SCREENER_FIELDS).key,
    dir: next() < 0.5 ? 'asc' : 'desc',
  };
  if (next() < 0.5) query.view = pick(SCREENER_VIEWS.filter((view) => view !== 'resumen'));
  return query;
}

describe('ida y vuelta', () => {
  it('parse(serialize(q)) equivale a q en 500 consultas variadas, sin errores', () => {
    const next = random(20261209);
    for (let i = 0; i < 500; i++) {
      const query = randomQuery(next);
      const text = serializeScreenerParams(query);
      const { query: back, errors } = parse(text);
      expect(errors, text).toEqual([]);
      expect(back, text).toEqual(query);
      expect(serializeScreenerParams(back), text).toBe(text);
    }
  });

  it('el texto cabe en el límite de los filtros guardados con consultas normales', () => {
    const next = random(7);
    for (let i = 0; i < 200; i++) {
      expect(serializeScreenerParams(randomQuery(next)).length).toBeLessThan(
        SCREENER_PARAMS_MAX_LENGTH,
      );
    }
  });

  it('el orden de los parámetros en la URL no cambia el resultado', () => {
    const next = random(99);
    for (let i = 0; i < 100; i++) {
      const query = randomQuery(next);
      const parts = serializeScreenerParams(query).split('&').filter(Boolean);
      const shuffled = [...parts];
      for (let j = shuffled.length - 1; j > 0; j--) {
        const k = Math.floor(next() * (j + 1));
        [shuffled[j], shuffled[k]] = [shuffled[k]!, shuffled[j]!];
      }
      expect(parse(shuffled.join('&')).query).toEqual(query);
    }
  });

  it('una URL no canónica da, tras analizarla y serializarla, el texto canónico', () => {
    const messy =
      'vista=resumen&dir=desc&orden=cap&industria=Software&industria=Banks&industria=Banks&' +
      'bolsa=%20NYSE&tipo=etf&tipo=accion&pe_max=20.0&pe_min=05&cap_min=10000.0&ver=mios&sma200=debajo';
    const { query, errors } = parse(messy);
    expect(errors).toEqual([]);
    expect(serializeScreenerParams(query)).toBe(
      'bolsa=NYSE&industria=Banks&industria=Software&cap_min=10000&pe_min=5&pe_max=20' +
        '&sma200=debajo&ver=mios',
    );
  });

  it('serializar lo analizado de cualquier URL, incluso con errores, da una URL sin errores', () => {
    const urls = [
      'pe_min=abc&tipo=bono&nada=1&orden=zz',
      'cap_min=5&cap_max=1&sma50=a&sma50=b',
      'bolsa=&industria=' + 'x'.repeat(200),
      'vol_min=1.5&rsi_max=101&ver=si&dir=x&vista=y',
      '',
    ];
    for (const url of urls) {
      const { query } = parse(url);
      const text = serializeScreenerParams(query);
      const again = parse(text);
      expect(again.errors, url).toEqual([]);
      expect(again.query, url).toEqual(query);
    }
  });

  it('la ida y vuelta conserva los valores con caracteres especiales', () => {
    const query = queryWith({
      industries: [...INDUSTRIES].sort(),
      exchanges: ['A&B', 'x=y', 'a+b', '100%', '#1'].sort(),
    });
    const { query: back, errors } = parse(serializeScreenerParams(query));
    expect(errors).toEqual([]);
    expect(back).toEqual(query);
  });

  it('cada campo de rango, uno a uno, da la ida y vuelta con sus límites', () => {
    for (const field of rangeFields) {
      for (const [min, max] of [
        [field.min, field.max],
        [field.min, undefined],
        [undefined, field.max],
        [field.min, field.min],
      ] as const) {
        const range = {
          ...(min !== undefined ? { min: min * field.urlFactor } : {}),
          ...(max !== undefined ? { max: max * field.urlFactor } : {}),
        };
        const query = queryWith({ ranges: { [field.key]: range } });
        const text = serializeScreenerParams(query);
        const back = parse(text);
        expect(back.errors, text).toEqual([]);
        expect(back.query, text).toEqual(query);
      }
    }
  });

  it('cada campo ordenable, en las dos direcciones, da la ida y vuelta', () => {
    for (const field of SCREENER_FIELDS) {
      for (const dir of ['asc', 'desc'] as const) {
        const query = queryWith({ sort: { field: field.key, dir } });
        const { query: back, errors } = parse(serializeScreenerParams(query));
        expect(errors).toEqual([]);
        expect(back.sort).toEqual({ field: field.key, dir });
      }
    }
  });

  it('cada vista da la ida y vuelta; resumen vuelve como la vista por defecto', () => {
    for (const view of SCREENER_VIEWS) {
      const { query } = parse(serializeScreenerParams(queryWith({ view })));
      expect(query.view).toBe(view === 'resumen' ? undefined : view);
    }
  });
});

describe('screenerRangeIsActive y activeScreenerKeys', () => {
  it('sin filtros no hay ninguno activo', () => {
    const query = defaultScreenerQuery();
    expect(activeScreenerKeys(query)).toEqual([]);
    for (const key of SCREENER_RANGE_KEYS) expect(screenerRangeIsActive(query, key)).toBe(false);
  });

  it('un rango está activo con el mínimo, el máximo o los dos (también si es 0)', () => {
    const query = queryWith({
      ranges: { pe: { min: 0 }, rsi: { max: 0 }, volume: { min: 1, max: 5 }, perf1m: {} },
    });
    expect(screenerRangeIsActive(query, 'pe')).toBe(true);
    expect(screenerRangeIsActive(query, 'rsi')).toBe(true);
    expect(screenerRangeIsActive(query, 'volume')).toBe(true);
    expect(screenerRangeIsActive(query, 'perf1m')).toBe(false);
    expect(screenerRangeIsActive(query, 'marketCap')).toBe(false);
  });

  it('lista los filtros que exigen un dato, en el orden de los campos y luego medias e industria', () => {
    const query = queryWith({
      ranges: { perf1y: { min: 10 }, marketCap: { min: 1 }, rsi: { max: 70 } },
      sma50: 'above',
      sma200: 'below',
      industries: ['Banks'],
    });
    expect(activeScreenerKeys(query)).toEqual([
      'marketCap',
      'rsi',
      'perf1y',
      'sma50',
      'sma200',
      'industry',
    ]);
  });

  it('el tipo, la bolsa, «Mis valores» y el orden no exigen datos', () => {
    const query = queryWith({
      types: ['etf'],
      exchanges: ['LSE'],
      mine: true,
      sort: { field: 'pe', dir: 'asc' },
      view: 'tecnico',
    });
    expect(activeScreenerKeys(query)).toEqual([]);
  });

  it('coincide con lo que analiza una URL', () => {
    const { query } = parse(
      'pe_max=25&sma200=encima&industria=Banks&tipo=accion&bolsa=NYSE&ver=mios',
    );
    expect(activeScreenerKeys(query)).toEqual(['pe', 'sma200', 'industry']);
  });
});

describe('compareScreenerRows', () => {
  const row = (
    overrides: Partial<ScreenerSortableRow> & { symbol: string },
  ): ScreenerSortableRow => ({
    name: overrides.symbol.toLowerCase(),
    price: null,
    changePercent: null,
    volume: null,
    marketCap: null,
    pe: null,
    dividendYield: null,
    rsi: null,
    distanceFromHigh: null,
    perf1m: null,
    perf3m: null,
    perf1y: null,
    ...overrides,
  });

  const order = (rows: ScreenerSortableRow[], field: ScreenerSortKey, dir: 'asc' | 'desc') =>
    [...rows].sort((a, b) => compareScreenerRows(a, b, { field, dir })).map((r) => r.symbol);

  it('ordena de menor a mayor y de mayor a menor', () => {
    const rows = [
      row({ symbol: 'B', pe: 20 }),
      row({ symbol: 'A', pe: 10 }),
      row({ symbol: 'C', pe: 30 }),
    ];
    expect(order(rows, 'pe', 'asc')).toEqual(['A', 'B', 'C']);
    expect(order(rows, 'pe', 'desc')).toEqual(['C', 'B', 'A']);
  });

  it('los vacíos van siempre al final, tanto en ascendente como en descendente', () => {
    const rows = [
      row({ symbol: 'N1', pe: null }),
      row({ symbol: 'B', pe: 20 }),
      row({ symbol: 'N2', pe: null }),
      row({ symbol: 'A', pe: 10 }),
      row({ symbol: 'C', pe: -5 }),
    ];
    expect(order(rows, 'pe', 'asc')).toEqual(['C', 'A', 'B', 'N1', 'N2']);
    expect(order(rows, 'pe', 'desc')).toEqual(['B', 'A', 'C', 'N1', 'N2']);
  });

  it('un número que no es finito cuenta como vacío', () => {
    const rows = [
      row({ symbol: 'NAN', rsi: Number.NaN }),
      row({ symbol: 'INF', rsi: Number.POSITIVE_INFINITY }),
      row({ symbol: 'A', rsi: 50 }),
      row({ symbol: 'NEG', rsi: Number.NEGATIVE_INFINITY }),
      row({ symbol: 'B', rsi: 60 }),
    ];
    expect(order(rows, 'rsi', 'asc')).toEqual(['A', 'B', 'INF', 'NAN', 'NEG']);
    expect(order(rows, 'rsi', 'desc')).toEqual(['B', 'A', 'INF', 'NAN', 'NEG']);
  });

  it('el cero y los negativos no son vacíos', () => {
    const rows = [
      row({ symbol: 'Z', perf1m: 0 }),
      row({ symbol: 'N', perf1m: null }),
      row({ symbol: 'M', perf1m: -2.5 }),
    ];
    expect(order(rows, 'perf1m', 'asc')).toEqual(['M', 'Z', 'N']);
    expect(order(rows, 'perf1m', 'desc')).toEqual(['Z', 'M', 'N']);
  });

  it('con valores iguales desempata por símbolo, siempre de la A a la Z', () => {
    const rows = [
      row({ symbol: 'MSFT', pe: 20 }),
      row({ symbol: 'AAPL', pe: 20 }),
      row({ symbol: 'NVDA', pe: 20 }),
      row({ symbol: 'ZZZ', pe: null }),
      row({ symbol: 'BBB', pe: null }),
    ];
    expect(order(rows, 'pe', 'asc')).toEqual(['AAPL', 'MSFT', 'NVDA', 'BBB', 'ZZZ']);
    expect(order(rows, 'pe', 'desc')).toEqual(['AAPL', 'MSFT', 'NVDA', 'BBB', 'ZZZ']);
  });

  it('ordena el texto sin distinguir mayúsculas', () => {
    const rows = [
      row({ symbol: 'A1', name: 'zeta Corp' }),
      row({ symbol: 'A2', name: 'Alpha Inc' }),
      row({ symbol: 'A3', name: 'beta Ltd' }),
      row({ symbol: 'A4', name: 'Gamma' }),
    ];
    expect(order(rows, 'name', 'asc')).toEqual(['A2', 'A3', 'A4', 'A1']);
    expect(order(rows, 'name', 'desc')).toEqual(['A1', 'A4', 'A3', 'A2']);
  });

  it('ordena por símbolo, también en descendente', () => {
    const rows = [row({ symbol: 'B' }), row({ symbol: 'A' }), row({ symbol: 'C' })];
    expect(order(rows, 'symbol', 'asc')).toEqual(['A', 'B', 'C']);
    expect(order(rows, 'symbol', 'desc')).toEqual(['C', 'B', 'A']);
  });

  it('ordena la distancia al máximo: de mayor (cerca del máximo) a menor', () => {
    const rows = [
      row({ symbol: 'FAR', distanceFromHigh: -40 }),
      row({ symbol: 'TOP', distanceFromHigh: 0 }),
      row({ symbol: 'NEAR', distanceFromHigh: -2.5 }),
      row({ symbol: 'NONE', distanceFromHigh: null }),
    ];
    expect(order(rows, 'distanceFromHigh', 'desc')).toEqual(['TOP', 'NEAR', 'FAR', 'NONE']);
    expect(order(rows, 'distanceFromHigh', 'asc')).toEqual(['FAR', 'NEAR', 'TOP', 'NONE']);
  });

  it('funciona con cada campo ordenable, con vacíos al final y en las dos direcciones', () => {
    for (const field of SCREENER_FIELDS) {
      if (field.key === 'symbol') continue; // el símbolo nunca está vacío
      const withValue = (symbol: string, value: string | number | null): ScreenerSortableRow => ({
        ...row({ symbol }),
        [field.key]: value,
      });
      const text = field.unit === 'text';
      const rows = [
        withValue('N', null),
        withValue('H', text ? 'zzz' : 9),
        withValue('L', text ? 'aaa' : 1),
      ];
      expect(order(rows, field.key, 'asc')).toEqual(['L', 'H', 'N']);
      expect(order(rows, field.key, 'desc')).toEqual(['H', 'L', 'N']);
    }
  });

  it('es antisimétrico y devuelve 0 solo con filas idénticas en lo que compara', () => {
    const a = row({ symbol: 'A', pe: 10 });
    const b = row({ symbol: 'B', pe: 10 });
    const sort = { field: 'pe', dir: 'desc' } as const;
    expect(compareScreenerRows(a, a, sort)).toBe(0);
    expect(Math.sign(compareScreenerRows(a, b, sort))).toBe(
      -Math.sign(compareScreenerRows(b, a, sort)),
    );
    expect(compareScreenerRows(a, b, sort)).toBeLessThan(0);
  });

  it('el resultado no depende del orden de entrada', () => {
    const rows = [
      row({ symbol: 'A', pe: 10 }),
      row({ symbol: 'B', pe: 10 }),
      row({ symbol: 'C', pe: null }),
      row({ symbol: 'D', pe: 5 }),
      row({ symbol: 'E', pe: null }),
      row({ symbol: 'F', pe: 30 }),
    ];
    const next = random(5);
    for (const dir of ['asc', 'desc'] as const) {
      const expected = order(rows, 'pe', dir);
      for (let i = 0; i < 20; i++) {
        const shuffled = [...rows];
        for (let j = shuffled.length - 1; j > 0; j--) {
          const k = Math.floor(next() * (j + 1));
          [shuffled[j], shuffled[k]] = [shuffled[k]!, shuffled[j]!];
        }
        expect(order(shuffled, 'pe', dir)).toEqual(expected);
      }
    }
  });
});

describe('distancia al máximo de 52 semanas (maximo)', () => {
  it('es un campo de rango y de orden, en porcentaje y de -100 a 0', () => {
    const field = getScreenerRangeField('distanceFromHigh');
    expect(field).toMatchObject({
      param: 'maximo',
      label: 'Desde el máximo de 52 semanas',
      unit: 'percent',
      filterable: true,
      sortable: true,
      defaultDirection: 'desc',
      min: -100,
      max: 0,
      integer: false,
      urlFactor: 1,
    });
  });

  it('«cerca de máximos» es maximo_min=-5: el mínimo se analiza como porcentaje de la fila', () => {
    const { query, errors } = parse('maximo_min=-5');
    expect(errors).toEqual([]);
    expect(query.ranges.distanceFromHigh).toEqual({ min: -5 });
  });

  it('acepta los dos extremos, también el 0 (en el máximo) y el -100', () => {
    expect(parse('maximo_min=-100&maximo_max=0')).toMatchObject({
      query: { ranges: { distanceFromHigh: { min: -100, max: 0 } } },
      errors: [],
    });
    // «-0» es el mismo 0 (no un cero negativo que se serializaría distinto).
    expect(parse('maximo_max=-0').query.ranges.distanceFromHigh).toEqual({ max: 0 });
  });

  it.each([
    ['maximo_max=1', '«maximo_max»'],
    ['maximo_min=5', '«maximo_min»'],
    ['maximo_min=-101', '«maximo_min»'],
    ['maximo_max=-100.5', '«maximo_max»'],
  ])('rechaza %s por salirse de -100 a 0', (text, name) => {
    const { query, errors } = parse(text);
    expect(query.ranges.distanceFromHigh).toBeUndefined();
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(name);
    expect(errors[0]).toContain('fuera de los límites');
    expect(errors[0]).toContain('de -100 a 0');
  });

  it('un mínimo mayor que el máximo es un error', () => {
    const { query, errors } = parse('maximo_min=-5&maximo_max=-10');
    expect(query.ranges.distanceFromHigh).toBeUndefined();
    expect(errors).toEqual([
      '«maximo_min»: el mínimo (-5) es mayor que el máximo («maximo_max»: -10).',
    ]);
  });

  it('se serializa y da la ida y vuelta como el resto de rangos, en su sitio (después de r1a)', () => {
    const query = queryWith({
      ranges: { distanceFromHigh: { min: -5 }, perf1y: { max: 40 }, rsi: { min: 30 } },
    });
    const text = serializeScreenerParams(query);
    expect(text).toBe('rsi_min=30&r1a_max=40&maximo_min=-5');
    const back = parse(text);
    expect(back.errors).toEqual([]);
    expect(back.query).toEqual(query);
    expect(serializeScreenerParams(queryWith({ ranges: { distanceFromHigh: { max: 0 } } }))).toBe(
      'maximo_max=0',
    );
  });

  it('ordenar por maximo sigue siendo orden=maximo (y sin dir: de mayor a menor)', () => {
    const query = queryWith({
      ranges: { distanceFromHigh: { min: -5 } },
      sort: { field: 'distanceFromHigh', dir: 'desc' },
    });
    expect(serializeScreenerParams(query)).toBe('maximo_min=-5&orden=maximo');
    expect(parse('maximo_min=-5&orden=maximo').query).toEqual(query);
  });

  it('cuenta como filtro activo (también con 0) y exige el dato: va entre los rangos, antes de las medias', () => {
    expect(
      activeScreenerKeys(queryWith({ ranges: { distanceFromHigh: { max: 0 } }, sma50: 'above' })),
    ).toEqual(['distanceFromHigh', 'sma50']);
    expect(
      activeScreenerKeys(
        queryWith({
          ranges: { distanceFromHigh: { min: -5 }, perf1y: { min: 1 }, pe: { max: 9 } },
        }),
      ),
    ).toEqual(['pe', 'perf1y', 'distanceFromHigh']);
    expect(
      screenerRangeIsActive(
        queryWith({ ranges: { distanceFromHigh: { min: -5 } } }),
        'distanceFromHigh',
      ),
    ).toBe(true);
    expect(screenerRangeIsActive(defaultScreenerQuery(), 'distanceFromHigh')).toBe(false);
  });
});
