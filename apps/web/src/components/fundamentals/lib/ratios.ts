import type { CompanyProfile, FundamentalRatios } from '@invertir/shared';
import { NO_VALUE, formatNumber } from '@/lib/format';
import { formatFraction, formatMultiple } from './format';

export type RatioKey = Exclude<keyof FundamentalRatios, 'price' | 'asOf' | 'priceSource'>;

/** Cómo se escribe el valor de un ratio. */
export type RatioFormat = 'multiple' | 'fraction' | 'signedFraction' | 'decimal';

export interface RatioDefinition {
  key: RatioKey;
  label: string;
  /** Explicación breve en lenguaje llano. */
  explanation: string;
  format: RatioFormat;
}

export interface RatioGroup {
  id: string;
  title: string;
  items: readonly RatioDefinition[];
}

/** Los ratios por grupo, en el orden de la pestaña. */
export const RATIO_GROUPS: readonly RatioGroup[] = [
  {
    id: 'valoracion',
    title: 'Valoración',
    items: [
      {
        key: 'pe',
        label: 'P/E (precio / utilidad)',
        explanation:
          'Cuántos dólares se pagan por cada dólar de utilidad de los últimos 12 meses. Un P/E alto suele indicar que se espera crecimiento.',
        format: 'multiple',
      },
      {
        key: 'ps',
        label: 'P/S (precio / ventas)',
        explanation:
          'El valor de mercado de la empresa entre sus ingresos de los últimos 12 meses.',
        format: 'multiple',
      },
      {
        key: 'pb',
        label: 'P/B (precio / valor en libros)',
        explanation:
          'El valor de mercado frente al capital contable: lo que valen los libros de la empresa.',
        format: 'multiple',
      },
      {
        key: 'evEbitda',
        label: 'EV/EBITDA',
        explanation:
          'El valor total de la empresa (con su deuda, sin su efectivo) entre su utilidad operativa antes de depreciaciones. La deuda es solo la financiera, sin arrendamientos: puede salir menor que en otras webs.',
        format: 'multiple',
      },
      {
        key: 'freeCashFlowYield',
        label: 'Rendimiento del flujo de caja libre',
        explanation:
          'El efectivo que le sobra a la empresa en 12 meses, como porcentaje de su valor de mercado.',
        format: 'fraction',
      },
    ],
  },
  {
    id: 'rentabilidad',
    title: 'Rentabilidad',
    items: [
      {
        key: 'grossMargin',
        label: 'Margen bruto',
        explanation: 'De cada dólar vendido, cuánto queda después del costo de lo vendido.',
        format: 'fraction',
      },
      {
        key: 'operatingMargin',
        label: 'Margen operativo',
        explanation:
          'Lo que queda de cada dólar vendido tras pagar todos los gastos de operar el negocio.',
        format: 'fraction',
      },
      {
        key: 'netMargin',
        label: 'Margen neto',
        explanation: 'La utilidad final por cada dólar vendido, ya con intereses e impuestos.',
        format: 'fraction',
      },
      {
        key: 'roe',
        label: 'ROE (rentabilidad sobre el capital)',
        explanation:
          'La utilidad que genera la empresa por cada dólar que han puesto los accionistas.',
        format: 'fraction',
      },
      {
        key: 'roa',
        label: 'ROA (rentabilidad sobre los activos)',
        explanation: 'La utilidad que obtiene la empresa por cada dólar de lo que posee.',
        format: 'fraction',
      },
    ],
  },
  {
    id: 'solidez',
    title: 'Solidez',
    items: [
      {
        key: 'debtToEquity',
        label: 'Deuda / capital contable',
        explanation:
          'Cuánto debe la empresa frente al capital de sus accionistas. Más de 1 significa que debe más de lo que aportaron. Cuenta solo la deuda financiera, sin arrendamientos, y por eso puede salir menor que en otras webs.',
        format: 'decimal',
      },
      {
        key: 'currentRatio',
        label: 'Liquidez corriente',
        explanation:
          'Lo que la empresa tiene a corto plazo entre lo que debe a corto plazo. Por encima de 1, puede cubrir lo que vence pronto.',
        format: 'decimal',
      },
      {
        key: 'beta',
        label: 'Beta',
        explanation:
          'Cuánto se mueve la acción frente al mercado: 1 es igual que el mercado; más de 1, más volátil.',
        format: 'decimal',
      },
    ],
  },
  {
    id: 'dividendo',
    title: 'Dividendo',
    items: [
      {
        key: 'dividendYield',
        label: 'Rentabilidad por dividendo',
        explanation: 'Lo que paga la empresa en dividendos al año, como porcentaje del precio.',
        format: 'fraction',
      },
      {
        key: 'payoutRatio',
        label: 'Pago de dividendos',
        explanation:
          'Qué parte de la utilidad neta se reparte entre los accionistas como dividendos.',
        format: 'fraction',
      },
    ],
  },
  {
    id: 'crecimiento',
    title: 'Crecimiento',
    items: [
      {
        key: 'revenueGrowthYoY',
        label: 'Crecimiento de los ingresos',
        explanation:
          'Cuánto crecieron (o bajaron) los ingresos frente al mismo periodo del año anterior.',
        format: 'signedFraction',
      },
      {
        key: 'epsGrowthYoY',
        label: 'Crecimiento del BPA',
        explanation:
          'Cuánto creció (o bajó) la utilidad por acción frente al mismo periodo del año anterior.',
        format: 'signedFraction',
      },
    ],
  },
];

/** Ratios que dependen del precio: sin precio no se pueden calcular. */
export const PRICE_RATIOS: ReadonlySet<RatioKey> = new Set([
  'pe',
  'ps',
  'pb',
  'evEbitda',
  'freeCashFlowYield',
  'dividendYield',
]);

/** Ratios que no existen en una empresa que no paga dividendos. */
const DIVIDEND_RATIOS: ReadonlySet<RatioKey> = new Set(['dividendYield', 'payoutRatio']);

/** Deuda/patrimonio y EV/EBITDA no son significativos en las entidades financieras. */
const FINANCIAL_EXPLAINED: ReadonlySet<RatioKey> = new Set(['debtToEquity', 'evEbitda']);

/** Conceptos que un banco o una aseguradora no presentan como una empresa industrial. */
const FINANCIAL_NOT_REPORTED: ReadonlySet<RatioKey> = new Set([
  'grossMargin',
  'operatingMargin',
  'currentRatio',
  'freeCashFlowYield',
]);

export const FINANCIAL_ENTITY_NOTE =
  'Es una entidad financiera (banco, aseguradora…). En ellas la deuda y el efectivo son parte del propio negocio, así que la deuda / capital contable y el EV/EBITDA no son significativos y no se calculan.';

export interface RatioDisplay {
  /** Texto del valor ("46.7×", "No aplica (pérdidas)", "—"). */
  text: string;
  /** `value` si hay dato; `na` si no aplica y se explica; `missing` si simplemente falta. */
  tone: 'value' | 'na' | 'missing';
  /** Nota corta bajo el valor, si hace falta. */
  note?: string;
}

function formatRatio(value: number, format: RatioFormat): string {
  switch (format) {
    case 'multiple':
      return formatMultiple(value);
    case 'fraction':
      return formatFraction(value);
    case 'signedFraction':
      return formatFraction(value, { signed: true });
    case 'decimal':
      return formatNumber(value, { decimals: 2 });
  }
}

/**
 * Cómo se muestra un ratio: su valor, o por qué no hay. Un P/E nulo con pérdidas dice "No aplica
 * (pérdidas)" y no una raya; en una entidad financiera, la deuda/capital y el EV/EBITDA explican
 * que no son significativos; y sin precio se dice que falta el precio.
 */
export function describeRatio(
  definition: RatioDefinition,
  ratios: FundamentalRatios,
  profile: Pick<CompanyProfile, 'isFinancial'> | null,
  context: RatioContext = {},
): RatioDisplay {
  const value = ratios[definition.key];
  if (typeof value === 'number' && Number.isFinite(value)) {
    return { text: formatRatio(value, definition.format), tone: 'value' };
  }

  const isFinancial = profile?.isFinancial === true;
  if (isFinancial && FINANCIAL_EXPLAINED.has(definition.key)) {
    return {
      text: 'No aplica',
      tone: 'na',
      note: 'En una entidad financiera la deuda y el efectivo son parte del negocio.',
    };
  }
  if (isFinancial && FINANCIAL_NOT_REPORTED.has(definition.key)) {
    return {
      text: 'No aplica',
      tone: 'na',
      note: 'Un banco o una aseguradora no presenta este concepto.',
    };
  }
  if (context.noDividends && DIVIDEND_RATIOS.has(definition.key)) {
    return { text: NO_DIVIDENDS_TEXT, tone: 'na' };
  }
  if (definition.key === 'pe' && ratios.price !== null) {
    const loss = ratios.netMargin !== null && ratios.netMargin < 0;
    if (loss)
      return {
        text: 'No aplica (pérdidas)',
        tone: 'na',
        note: 'La empresa tuvo pérdidas en los últimos 12 meses.',
      };
  }
  if (PRICE_RATIOS.has(definition.key) && ratios.price === null) {
    return { text: 'Sin precio', tone: 'missing', note: 'Falta la cotización para calcularlo.' };
  }
  return { text: NO_VALUE, tone: 'missing' };
}

export const NO_DIVIDENDS_TEXT = 'Sin dividendos en los últimos 12 meses';

/** Datos de fuera de los ratios que permiten explicar un valor ausente. */
export interface RatioContext {
  /** Los 4 últimos trimestres no declaran dividendos (ver `hasNoDividends`). */
  noDividends?: boolean;
}

export type PriceNote =
  | { kind: 'quote'; price: number; asOf: string | null }
  | { kind: 'profile'; price: number; asOf: string | null }
  | { kind: 'none' };

/** De dónde sale el precio con el que se calcularon los ratios. */
export function priceNote(ratios: FundamentalRatios): PriceNote {
  if (ratios.price === null || ratios.priceSource === null) return { kind: 'none' };
  // Sin `priceSource` (una API antigua) un precio con fecha viene de la cotización.
  const source = ratios.priceSource ?? (ratios.asOf ? 'quote' : 'profile');
  return { kind: source, price: ratios.price, asOf: ratios.asOf };
}
