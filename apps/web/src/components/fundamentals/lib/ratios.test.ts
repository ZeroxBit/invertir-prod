import { describe, expect, it } from 'vitest';
import { makeRatios } from '../test-fixtures';
import {
  FINANCIAL_ENTITY_NOTE,
  NO_DIVIDENDS_TEXT,
  PRICE_RATIOS,
  RATIO_GROUPS,
  describeRatio,
  priceNote,
  type RatioDefinition,
} from './ratios';

const ratio = (key: RatioDefinition['key']) =>
  RATIO_GROUPS.flatMap((group) => group.items).find((item) => item.key === key) as RatioDefinition;

const industrial = { isFinancial: false };
const bank = { isFinancial: true };

describe('RATIO_GROUPS', () => {
  it('son cinco grupos en el orden de la pestaña', () => {
    expect(RATIO_GROUPS.map((group) => group.title)).toEqual([
      'Valoración',
      'Rentabilidad',
      'Solidez',
      'Dividendo',
      'Crecimiento',
    ]);
  });

  it('cada ratio lleva una explicación en lenguaje llano y no se repite', () => {
    const items = RATIO_GROUPS.flatMap((group) => group.items);

    expect(new Set(items.map((item) => item.key)).size).toBe(items.length);
    for (const item of items) expect(item.explanation.length).toBeGreaterThan(30);
  });

  it('deuda / capital contable y EV/EBITDA avisan de que la deuda es solo la financiera, sin arrendamientos', () => {
    expect(ratio('debtToEquity').explanation).toContain(
      'Cuenta solo la deuda financiera, sin arrendamientos, y por eso puede salir menor que en otras webs.',
    );
    expect(ratio('evEbitda').explanation).toContain(
      'La deuda es solo la financiera, sin arrendamientos: puede salir menor que en otras webs.',
    );
  });

  it('cubre todos los ratios del contrato (excepto el precio y su origen)', () => {
    const keys = RATIO_GROUPS.flatMap((group) => group.items.map((item) => item.key)).sort();

    expect(keys).toEqual(
      Object.keys(makeRatios())
        .filter((key) => !['price', 'asOf', 'priceSource'].includes(key))
        .sort(),
    );
  });
});

describe('describeRatio: valores', () => {
  const ratios = makeRatios();

  it('los múltiplos van con ×, las fracciones como porcentaje y el resto con 2 decimales', () => {
    expect(describeRatio(ratio('pe'), ratios, industrial)).toEqual({
      text: '46.7×',
      tone: 'value',
    });
    expect(describeRatio(ratio('netMargin'), ratios, industrial).text).toBe('16.8%');
    expect(describeRatio(ratio('roe'), ratios, industrial).text).toBe('11.6%');
    expect(describeRatio(ratio('debtToEquity'), ratios, industrial).text).toBe('0.10');
    expect(describeRatio(ratio('currentRatio'), ratios, industrial).text).toBe('2.72');
    expect(describeRatio(ratio('beta'), ratios, industrial).text).toBe('2.61');
  });

  it('los crecimientos llevan signo', () => {
    expect(describeRatio(ratio('revenueGrowthYoY'), ratios, industrial).text).toBe('+41.9%');
    expect(
      describeRatio(ratio('epsGrowthYoY'), makeRatios({ epsGrowthYoY: -0.2 }), industrial).text,
    ).toBe('-20.0%');
  });

  it('un cero es un valor, no una falta', () => {
    expect(describeRatio(ratio('payoutRatio'), makeRatios({ payoutRatio: 0 }), industrial)).toEqual(
      {
        text: '0.0%',
        tone: 'value',
      },
    );
  });
});

describe('describeRatio: P/E con pérdidas', () => {
  it('con pérdidas dice "No aplica (pérdidas)", no una raya', () => {
    const loss = makeRatios({ pe: null, netMargin: -0.12 });

    expect(describeRatio(ratio('pe'), loss, industrial)).toMatchObject({
      text: 'No aplica (pérdidas)',
      tone: 'na',
    });
  });

  it('un P/E nulo sin pérdidas (falta un dato) es una raya', () => {
    expect(
      describeRatio(ratio('pe'), makeRatios({ pe: null, netMargin: 0.1 }), industrial),
    ).toEqual({
      text: '—',
      tone: 'missing',
    });
  });

  it('el P/E con pérdidas solo se dice si hay precio; sin precio, falta el precio', () => {
    const noPrice = makeRatios({
      pe: null,
      netMargin: -0.12,
      price: null,
      priceSource: null,
      asOf: null,
    });

    expect(describeRatio(ratio('pe'), noPrice, industrial)).toMatchObject({
      text: 'Sin precio',
      tone: 'missing',
    });
  });
});

describe('describeRatio: entidades financieras', () => {
  const jpm = makeRatios({
    debtToEquity: null,
    evEbitda: null,
    grossMargin: null,
    operatingMargin: null,
    currentRatio: null,
    freeCashFlowYield: null,
  });

  it('explica por qué faltan deuda/capital y EV/EBITDA', () => {
    for (const key of ['debtToEquity', 'evEbitda'] as const) {
      const display = describeRatio(ratio(key), jpm, bank);
      expect(display).toMatchObject({ text: 'No aplica', tone: 'na' });
      expect(display.note).toContain('entidad financiera');
    }
  });

  it('los conceptos que un banco no presenta también dicen "No aplica"', () => {
    for (const key of [
      'grossMargin',
      'operatingMargin',
      'currentRatio',
      'freeCashFlowYield',
    ] as const) {
      expect(describeRatio(ratio(key), jpm, bank)).toMatchObject({ text: 'No aplica', tone: 'na' });
    }
  });

  it('en una empresa que no es financiera, la misma falta es una raya', () => {
    expect(describeRatio(ratio('debtToEquity'), jpm, industrial)).toEqual({
      text: '—',
      tone: 'missing',
    });
  });

  it('lo que sí existe se muestra igual en un banco', () => {
    expect(describeRatio(ratio('roe'), makeRatios({ roe: 0.179 }), bank).text).toBe('17.9%');
  });

  it('la nota general de entidad financiera explica deuda y EV/EBITDA', () => {
    expect(FINANCIAL_ENTITY_NOTE).toContain('deuda');
    expect(FINANCIAL_ENTITY_NOTE).toContain('EV/EBITDA');
  });
});

describe('describeRatio: sin precio', () => {
  const noPrice = makeRatios({
    pe: null,
    ps: null,
    pb: null,
    evEbitda: null,
    freeCashFlowYield: null,
    dividendYield: null,
    price: null,
    asOf: null,
    priceSource: null,
  });

  it('los ratios que dependen del precio dicen "Sin precio"', () => {
    for (const key of PRICE_RATIOS) {
      expect(describeRatio(ratio(key), noPrice, industrial)).toMatchObject({
        text: 'Sin precio',
        tone: 'missing',
      });
    }
  });

  it('los demás se muestran con normalidad', () => {
    expect(describeRatio(ratio('netMargin'), noPrice, industrial).tone).toBe('value');
  });
});

describe('priceNote', () => {
  it('una cotización con su fecha', () => {
    expect(priceNote(makeRatios())).toEqual({
      kind: 'quote',
      price: 214.67,
      asOf: '2026-12-03T14:45:25.000Z',
    });
  });

  it('el precio de Finnhub (priceSource = profile)', () => {
    expect(priceNote(makeRatios({ priceSource: 'profile', asOf: null, price: 95.72 }))).toEqual({
      kind: 'profile',
      price: 95.72,
      asOf: null,
    });
  });

  it('sin precio', () => {
    expect(priceNote(makeRatios({ price: null, priceSource: null, asOf: null }))).toEqual({
      kind: 'none',
    });
  });

  it('con una API antigua sin priceSource, un precio con fecha es una cotización', () => {
    const old: Record<string, unknown> = { ...makeRatios() };
    delete old.priceSource;
    expect(priceNote(old as never).kind).toBe('quote');
    expect(priceNote({ ...old, asOf: null } as never).kind).toBe('profile');
  });
});

describe('describeRatio: empresa que no paga dividendos', () => {
  const noPay = makeRatios({ dividendYield: null, payoutRatio: null });

  it('con noDividends, la rentabilidad por dividendo y el payout lo dicen en vez de "—"', () => {
    for (const key of ['dividendYield', 'payoutRatio'] as const) {
      expect(describeRatio(ratio(key), noPay, industrial, { noDividends: true })).toEqual({
        text: 'Sin dividendos en los últimos 12 meses',
        tone: 'na',
      });
    }
    expect(NO_DIVIDENDS_TEXT).toBe('Sin dividendos en los últimos 12 meses');
  });

  it('sin noDividends (dato que falta o contexto vacío), siguen siendo una raya', () => {
    for (const context of [undefined, {}, { noDividends: false }]) {
      expect(describeRatio(ratio('dividendYield'), noPay, industrial, context)).toEqual({
        text: '—',
        tone: 'missing',
      });
    }
  });

  it('solo afecta a los ratios de dividendo', () => {
    const display = describeRatio(
      ratio('revenueGrowthYoY'),
      makeRatios({ revenueGrowthYoY: null }),
      industrial,
      { noDividends: true },
    );

    expect(display).toEqual({ text: '—', tone: 'missing' });
  });

  it('un valor real manda sobre el contexto', () => {
    expect(
      describeRatio(ratio('dividendYield'), makeRatios({ dividendYield: 0.012 }), industrial, {
        noDividends: true,
      }),
    ).toEqual({ text: '1.2%', tone: 'value' });
  });
});
