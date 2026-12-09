import {
  SAVED_SCREEN_NAME_MAX,
  SCREENER_PARAMS_MAX_LENGTH,
  defaultScreenerQuery,
  parseScreenerParams,
  serializeScreenerParams,
} from '@invertir/shared';
import { describe, expect, it } from 'vitest';

import {
  parseCreateSavedScreen,
  parseUpdateSavedScreen,
  readScreenName,
  readScreenParams,
} from './saved-screen-input';

const nameOf = (value: unknown) => {
  const errors: string[] = [];
  return { value: readScreenName(value, errors), errors };
};
const paramsOf = (value: unknown) => {
  const errors: string[] = [];
  return { value: readScreenParams(value, errors), errors };
};

describe('readScreenName', () => {
  it('lo recorta', () => {
    expect(nameOf('  Dividendos altos \n')).toEqual({ value: 'Dividendos altos', errors: [] });
  });

  it('de 1 a 60 caracteres', () => {
    expect(nameOf('a').value).toBe('a');
    expect(nameOf('a'.repeat(SAVED_SCREEN_NAME_MAX)).value).toBe('a'.repeat(60));
    expect(nameOf('a'.repeat(SAVED_SCREEN_NAME_MAX + 1)).errors).toEqual([
      'name admite como máximo 60 caracteres',
    ]);
  });

  it('cuenta caracteres, no unidades UTF-16 (60 emojis caben, como en PostgreSQL)', () => {
    expect(nameOf('😀'.repeat(60)).value).toBe('😀'.repeat(60));
    expect(nameOf('😀'.repeat(61)).errors).toHaveLength(1);
  });

  it('el límite se mide una vez recortado', () => {
    expect(nameOf(`  ${'a'.repeat(60)}  `).value).toBe('a'.repeat(60));
  });

  it.each(['', '   ', '\n\t '])('rechaza un nombre vacío o solo de espacios (%j)', (value) => {
    expect(nameOf(value).errors).toEqual(['name no puede estar vacío']);
  });

  it.each([undefined, null, 5, true, ['a'], { a: 1 }])(
    'rechaza lo que no es un texto (%j)',
    (value) => {
      expect(nameOf(value).errors).toEqual(['name debe ser un texto']);
    },
  );

  it('rechaza saltos de línea y otros caracteres de control dentro del nombre', () => {
    expect(nameOf('uno\ndos').errors).toEqual([
      'name no puede llevar saltos de línea ni otros caracteres de control',
    ]);
    expect(nameOf('uno\u0000dos').errors).toHaveLength(1);
  });

  it('admite acentos, eñes, espacios y signos', () => {
    expect(nameOf('Pequeñas ¡baratas! (P/E < 10)').value).toBe('Pequeñas ¡baratas! (P/E < 10)');
  });
});

describe('readScreenParams', () => {
  it('guarda la forma CANÓNICA: orden fijo, listas ordenadas y sin lo que está por defecto', () => {
    const { value, errors } = paramsOf(
      'orden=pe&dir=desc&pe_max=25&industria=B&industria=A&cap_min=10000&vista=resumen',
    );
    expect(errors).toEqual([]);
    expect(value).toBe('industria=A&industria=B&cap_min=10000&pe_max=25&orden=pe');
  });

  it('el filtro por defecto es la cadena vacía', () => {
    expect(paramsOf('')).toEqual({ value: '', errors: [] });
    expect(paramsOf('orden=cap&dir=desc').value).toBe('');
  });

  it('acepta un «?» inicial y lo quita', () => {
    expect(paramsOf('?tipo=etf').value).toBe('tipo=etf');
  });

  it('la forma canónica da ida y vuelta con el analizador de shared', () => {
    const canonical = paramsOf(
      'sma200=debajo&r1a_min=-20&bolsa=NYSE&ver=mios&orden=rsi&dir=asc',
    ).value;
    const reparsed = parseScreenerParams(new URLSearchParams(canonical));
    expect(reparsed.errors).toEqual([]);
    expect(serializeScreenerParams(reparsed.query)).toBe(canonical);
  });

  it('dos escrituras equivalentes dan el mismo texto', () => {
    expect(paramsOf('pe_max=25.0&tipo=etf&tipo=accion&bolsa=%20NYSE').value).toBe(
      paramsOf('bolsa=NYSE&pe_max=25').value,
    );
  });

  it('conserva la vista cuando no es la de por defecto', () => {
    expect(paramsOf('vista=tecnico').value).toBe('vista=tecnico');
  });

  it('un error de parseScreenerParams es un error de params, con su mensaje en español', () => {
    const result = paramsOf('pe_min=abc&rsi_max=200&nada=1');
    expect(result.value).toBeUndefined();
    expect(result.errors).toHaveLength(3);
    expect(result.errors.every((error) => error.startsWith('params no es válido: '))).toBe(true);
    expect(result.errors.join('\n')).toContain('«pe_min»: «abc» no es un número.');
    expect(result.errors.join('\n')).toContain('«nada»: parámetro desconocido.');
  });

  it('un rango al revés es un error', () => {
    expect(paramsOf('pe_min=30&pe_max=10').errors).toHaveLength(1);
  });

  it.each([undefined, null, 5, ['pe_min=1'], { pe_min: 1 }])(
    'rechaza lo que no es un texto (%j)',
    (value) => {
      expect(paramsOf(value).errors).toEqual([
        'params debe ser un texto (la cadena de consulta del filtro, puede ser vacía)',
      ]);
    },
  );

  it('rechaza más de 2000 caracteres', () => {
    const tooLong = `industria=${'a'.repeat(SCREENER_PARAMS_MAX_LENGTH)}`;
    expect(paramsOf(tooLong).errors).toEqual(['params admite como máximo 2000 caracteres']);
  });

  it('rechaza una forma canónica de más de 2000 caracteres aunque la escrita sea más corta', () => {
    // 20 industrias de unos 64 caracteres con 31 espacios cada una: escritas con «+» caben, pero
    // codificadas con %20 (como las serializa shared) pasan de 2000.
    const industries = Array.from(
      { length: 20 },
      (_unused, index) => `n${String(index).padStart(2, '0')} ${'a '.repeat(30)}z`,
    );
    const raw = industries.map((value) => `industria=${value.replaceAll(' ', '+')}`).join('&');
    expect(raw.length).toBeLessThanOrEqual(SCREENER_PARAMS_MAX_LENGTH);
    const result = paramsOf(raw);
    expect(result.value).toBeUndefined();
    expect(result.errors).toEqual([
      'params admite como máximo 2000 caracteres una vez ordenados y codificados',
    ]);
  });

  it('el límite de la forma canónica coincide con el de shared', () => {
    const canonical = serializeScreenerParams(defaultScreenerQuery());
    expect(canonical.length).toBeLessThanOrEqual(SCREENER_PARAMS_MAX_LENGTH);
  });
});

describe('parseCreateSavedScreen', () => {
  it('name y params, con el nombre recortado y los parámetros canónicos', () => {
    expect(parseCreateSavedScreen({ name: '  Baratas ', params: 'pe_max=15&tipo=accion' })).toEqual(
      {
        ok: true,
        value: { name: 'Baratas', params: 'tipo=accion&pe_max=15' },
      },
    );
  });

  it('params puede ser vacío', () => {
    expect(parseCreateSavedScreen({ name: 'Todo', params: '' })).toEqual({
      ok: true,
      value: { name: 'Todo', params: '' },
    });
  });

  it('ambos son obligatorios', () => {
    expect(parseCreateSavedScreen({})).toEqual({
      ok: false,
      errors: ['name es obligatorio', 'params es obligatorio (puede ser un texto vacío)'],
    });
    expect(parseCreateSavedScreen({ name: 'X' })).toEqual({
      ok: false,
      errors: ['params es obligatorio (puede ser un texto vacío)'],
    });
  });

  it('acumula los errores de los dos campos', () => {
    const result = parseCreateSavedScreen({ name: '', params: 'pe_min=abc' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors).toHaveLength(2);
  });

  it('rechaza propiedades desconocidas', () => {
    expect(parseCreateSavedScreen({ name: 'X', params: '', extra: 1 })).toEqual({
      ok: false,
      errors: ['La propiedad "extra" no es válida: usa name y params'],
    });
  });

  it.each([null, undefined, 'texto', 5, [], [{ name: 'X', params: '' }]])(
    'rechaza un cuerpo que no es un objeto (%j)',
    (body) => {
      expect(parseCreateSavedScreen(body)).toEqual({
        ok: false,
        errors: ['El cuerpo debe ser un objeto JSON con name y params'],
      });
    },
  );
});

describe('parseUpdateSavedScreen', () => {
  it('solo el nombre', () => {
    expect(parseUpdateSavedScreen({ name: ' Nuevo ' })).toEqual({
      ok: true,
      value: { name: 'Nuevo' },
    });
  });

  it('solo los parámetros, en forma canónica', () => {
    expect(parseUpdateSavedScreen({ params: 'rsi_max=30&tipo=etf' })).toEqual({
      ok: true,
      value: { params: 'tipo=etf&rsi_max=30' },
    });
  });

  it('los dos', () => {
    expect(parseUpdateSavedScreen({ name: 'N', params: '' })).toEqual({
      ok: true,
      value: { name: 'N', params: '' },
    });
  });

  it('params vacío es un cambio válido (filtro por defecto), no «no indicado»', () => {
    expect(parseUpdateSavedScreen({ params: '' })).toEqual({ ok: true, value: { params: '' } });
  });

  it('sin ninguno de los dos, error', () => {
    expect(parseUpdateSavedScreen({})).toEqual({
      ok: false,
      errors: ['Indica name o params (o los dos) para cambiar el filtro'],
    });
  });

  it('aplica las mismas reglas que al crear', () => {
    expect(parseUpdateSavedScreen({ name: '  ' })).toEqual({
      ok: false,
      errors: ['name no puede estar vacío'],
    });
    expect(parseUpdateSavedScreen({ name: 5 })).toEqual({
      ok: false,
      errors: ['name debe ser un texto'],
    });
    expect(parseUpdateSavedScreen({ params: 'zzz=1' }).ok).toBe(false);
    expect(parseUpdateSavedScreen({ other: 1 })).toEqual({
      ok: false,
      errors: ['La propiedad "other" no es válida: usa name y params'],
    });
  });

  it('un name o params nulo no se toma como «no indicado»: es un error', () => {
    expect(parseUpdateSavedScreen({ name: null })).toEqual({
      ok: false,
      errors: ['name debe ser un texto'],
    });
    expect(parseUpdateSavedScreen({ params: null }).ok).toBe(false);
  });

  it('un cuerpo que no es un objeto, error', () => {
    expect(parseUpdateSavedScreen('x')).toEqual({
      ok: false,
      errors: ['El cuerpo debe ser un objeto JSON con name y params'],
    });
  });
});
