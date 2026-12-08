import {
  BALANCE_ITEMS,
  CASHFLOW_ITEMS,
  INCOME_ITEMS,
  type BalanceValues,
  type CashflowItemKey,
  type CashflowValues,
  type FinancialStatementRow,
  type IncomeValues,
} from '@invertir/shared';

import { isRecord } from '../internal/http';
import {
  conceptNames,
  BALANCE_CONCEPTS,
  BASIC_SHARES_CONCEPTS,
  CASHFLOW_CONCEPTS,
  DEI_SHARES_CONCEPT,
  INCOME_CONCEPTS,
  LIABILITIES_FALLBACK,
  LONG_TERM_DEBT_INCLUDING_CURRENT,
  POSITIVE_MAGNITUDE_ITEMS,
  SHORT_TERM_DEBT_PARTS,
  type ConceptPart,
  type ConceptSource,
  type ConceptSum,
} from './concepts';
import { dayToIso, fromDay, toDay } from './dates';
import type { SecCompanyFacts, SecConcept, SecFact } from './types';

/** Mensaje cuando la empresa presenta sus cuentas con la taxonomía IFRS (formularios 20-F y 40-F). */
export const IFRS_UNAVAILABLE_REASON =
  'Esta empresa presenta sus cuentas en formato internacional (IFRS), que todavía no admitimos';

/** Mensaje cuando la SEC no tiene hechos contables de la empresa. */
export const NO_FACTS_UNAVAILABLE_REASON = 'La SEC no tiene estados financieros de esta empresa';

/** Mensaje cuando hay hechos pero ninguno encaja con las partidas que normalizamos. */
export const NO_STATEMENTS_UNAVAILABLE_REASON =
  'La SEC no tiene estados financieros reconocibles de esta empresa';

/** Mensaje cuando la empresa todavía no ha presentado ningún informe anual (por ejemplo, una salida a bolsa reciente). */
export const NO_ANNUAL_REPORT_UNAVAILABLE_REASON =
  'Esta empresa todavía no ha presentado un informe anual (10-K) con estados financieros';

/** Un periodo (anual o trimestral) normalizado: lo que devuelve {@link normalizeFacts}. */
export interface NormalizedStatementRow extends FinancialStatementRow {
  /** Número de acceso del informe del que sale (`0000320193-26-000026`), si se conoce. */
  accession?: string;
}

/** Resultado de {@link normalizeFacts}. */
export interface NormalizedFinancials {
  /** Divisa de los importes (código ISO 4217; casi siempre `USD`). */
  currency: string;
  /** Periodos anuales, del más reciente al más antiguo. */
  annual: NormalizedStatementRow[];
  /** Periodos trimestrales (con el T4 calculado), del más reciente al más antiguo. */
  quarter: NormalizedStatementRow[];
  /**
   * Última fecha de presentación de un informe periódico (10-K o 10-Q) con datos (instante ISO 8601
   * a medianoche UTC: la SEC solo informa el día). Sirve para detectar informes nuevos. Ausente si
   * no hay datos.
   */
  lastFiledAt?: string;
  /** Presente cuando no hay estados utilizables (por ejemplo, empresas con cuentas en IFRS). */
  unavailable?: { reason: string };
}

// ---------------------------------------------------------------------------------------------
// Observaciones (datos de la SEC) e índices
// ---------------------------------------------------------------------------------------------

/** Un dato de la SEC con las fechas como números de día. */
interface Obs {
  /** Inicio (día), o `undefined` si es un dato puntual (balance). */
  s: number | undefined;
  /** Fin (día). */
  e: number;
  val: number;
  accn: string;
  form: string;
  /** Día de presentación (`YYYY-MM-DD`, comparable como texto). */
  filed: string;
  fy: number | undefined;
}

/** Los datos de un concepto, ya sin duplicados y con índices por fecha de fin. */
interface Series {
  /** Datos puntuales por día. */
  instant: Map<number, Obs>;
  /** Datos de un periodo por día de fin (el más reciente de cada periodo). */
  byEnd: Map<number, Obs[]>;
  /** Todas las versiones de cada periodo de tiempo por día de fin (una por informe que lo presenta). */
  history: Map<number, Obs[]>;
}

/** Rangos de duración (en días, contando ambos extremos) que se aceptan, tolerando 52 y 53 semanas. */
const QUARTER_SPAN = { min: 80, max: 100 } as const;
const YEAR_SPAN = { min: 350, max: 380 } as const;

/** Días de tolerancia al comparar el inicio de dos periodos o la fecha de un balance. */
const DATE_TOLERANCE = 3;
const BALANCE_TOLERANCE = 4;

/** Diferencia máxima entre las acciones de la portada y el promedio del periodo para aceptarlas. */
const COVER_SHARES_TOLERANCE = 0.25;

/** Ejercicios recientes que fijan la convención del año fiscal de la empresa. */
const RECENT_YEARS_FOR_LABELS = 4;

const MS_PER_DAY = 86_400_000;

function span(obs: Obs): number {
  return obs.s === undefined ? 0 : obs.e - obs.s + 1;
}

function inSpan(obs: Obs, range: { min: number; max: number }): boolean {
  const days = span(obs);
  return days >= range.min && days <= range.max;
}

/** Devuelve el dato más reciente por `filed` (y, a igualdad, por número de acceso). */
function isNewer(a: Obs, b: Obs): boolean {
  return a.filed > b.filed || (a.filed === b.filed && a.accn > b.accn);
}

/** Índices de los hechos de una o varias empresas (la actual y sus predecesoras). */
class FactIndex {
  private readonly raw = new Map<string, Obs[]>();
  private readonly cache = new Map<string, Series>();

  constructor(private readonly inputs: readonly SecCompanyFacts[]) {}

  /** `true` si alguna entrada trae al menos un concepto de la taxonomía. */
  hasTaxonomy(taxonomy: string): boolean {
    return this.inputs.some((input) => {
      const concepts = input.facts?.[taxonomy];
      return isRecord(concepts) && Object.keys(concepts).length > 0;
    });
  }

  /** Unidades con datos del concepto, con su número de datos. */
  unitCounts(taxonomy: string, concept: string): Map<string, number> {
    const counts = new Map<string, number>();
    for (const input of this.inputs) {
      const units = (input.facts?.[taxonomy]?.[concept] as SecConcept | undefined)?.units;
      if (!isRecord(units)) continue;
      for (const [unit, facts] of Object.entries(units)) {
        if (Array.isArray(facts)) counts.set(unit, (counts.get(unit) ?? 0) + facts.length);
      }
    }
    return counts;
  }

  /** Última fecha de presentación (`YYYY-MM-DD`) de un informe periódico con hechos en las taxonomías indicadas. */
  lastFiled(taxonomies: readonly string[]): string | undefined {
    let last: string | undefined;
    for (const input of this.inputs) {
      for (const taxonomy of taxonomies) {
        const concepts = input.facts?.[taxonomy];
        if (!isRecord(concepts)) continue;
        for (const concept of Object.values(concepts) as SecConcept[]) {
          if (!isRecord(concept?.units)) continue;
          for (const facts of Object.values(concept.units)) {
            if (!Array.isArray(facts)) continue;
            for (const fact of facts) {
              const filed = fact?.filed;
              if (typeof fact?.form !== 'string' || !PERIODIC_FORM.test(fact.form)) continue;
              if (typeof filed === 'string' && (last === undefined || filed > last)) last = filed;
            }
          }
        }
      }
    }
    return last;
  }

  /** Todos los datos de un concepto en una unidad, sin quitar duplicados. */
  rawObs(taxonomy: string, concept: string, unit: string): Obs[] {
    const key = `${taxonomy}|${concept}|${unit}`;
    const cached = this.raw.get(key);
    if (cached) return cached;
    const out: Obs[] = [];
    for (const input of this.inputs) {
      const facts = (input.facts?.[taxonomy]?.[concept] as SecConcept | undefined)?.units?.[unit];
      if (!Array.isArray(facts)) continue;
      for (const fact of facts as SecFact[]) {
        const obs = toObs(fact);
        if (obs) out.push(obs);
      }
    }
    this.raw.set(key, out);
    return out;
  }

  /**
   * Datos de un concepto de `us-gaap` sin duplicados: si el mismo periodo está en varios informes
   * (el del año siguiente lo repite como comparativo), se queda el de `filed` más reciente, que es
   * el reexpresado si hubo reexpresión.
   */
  series(concept: string, unit: string): Series {
    const key = `us-gaap|${concept}|${unit}`;
    const cached = this.cache.get(key);
    if (cached) return cached;
    const latest = new Map<string, Obs>();
    for (const obs of this.rawObs('us-gaap', concept, unit)) {
      const id = `${obs.s ?? ''}|${obs.e}`;
      const previous = latest.get(id);
      if (!previous || isNewer(obs, previous)) latest.set(id, obs);
    }
    const series: Series = { instant: new Map(), byEnd: new Map(), history: new Map() };
    for (const obs of this.rawObs('us-gaap', concept, unit)) {
      if (obs.s === undefined) continue;
      const versions = series.history.get(obs.e);
      if (versions) versions.push(obs);
      else series.history.set(obs.e, [obs]);
    }
    for (const obs of latest.values()) {
      if (obs.s === undefined) {
        series.instant.set(obs.e, obs);
      } else {
        const list = series.byEnd.get(obs.e);
        if (list) list.push(obs);
        else series.byEnd.set(obs.e, [obs]);
      }
    }
    this.cache.set(key, series);
    return series;
  }
  /** Serie de una alternativa: un concepto, o la suma de sus partes (ver {@link ConceptSum}). */
  sourceSeries(source: ConceptSource, unit: string): Series {
    return typeof source === 'string' ? this.series(source, unit) : this.sumSeries(source, unit);
  }

  /**
   * Serie de una suma de partes, por periodo: para cada periodo (inicio y fin), cada parte aporta un
   * solo concepto (el primero con dato, o el mayor si la parte es `largest`) y la suma existe si
   * están todas las partes no opcionales y hay al menos una. El dato resultante lleva el informe
   * más reciente de los que aporta. Las versiones (`history`) se arman por informe, con las partes
   * que presenta el mismo informe.
   */
  private sumSeries(source: ConceptSum, unit: string): Series {
    const key = `sum|${unit}|${JSON.stringify(source)}`;
    const cached = this.cache.get(key);
    if (cached) return cached;

    const idOf = (obs: Obs) => `${obs.s}|${obs.e}`;
    const alternatives = source.parts.map((part) =>
      part.concepts.map((concept) => this.series(concept, unit)),
    );

    const combine = (picked: readonly (Obs | undefined)[]): Obs | undefined => {
      const present = picked.filter((obs): obs is Obs => obs !== undefined);
      if (present.length === 0) return undefined;
      if (source.parts.some((part, i) => !part.optional && picked[i] === undefined))
        return undefined;
      let newest = present[0] as Obs;
      for (const obs of present) if (isNewer(obs, newest)) newest = obs;
      return {
        s: newest.s,
        e: newest.e,
        val: present.reduce((total, obs) => total + obs.val, 0),
        accn: newest.accn,
        form: newest.form,
        filed: newest.filed,
        fy: newest.fy,
      };
    };

    // Los datos más recientes de cada periodo.
    const latest = alternatives.map((list) =>
      list.map((series) => {
        const byId = new Map<string, Obs>();
        for (const obsList of series.byEnd.values())
          for (const obs of obsList) byId.set(idOf(obs), obs);
        return byId;
      }),
    );
    const ids = new Set<string>();
    for (const part of latest) for (const byId of part) for (const id of byId.keys()) ids.add(id);

    const result: Series = { instant: new Map(), byEnd: new Map(), history: new Map() };
    const push = (map: Map<number, Obs[]>, obs: Obs) => {
      const list = map.get(obs.e);
      if (list) list.push(obs);
      else map.set(obs.e, [obs]);
    };
    for (const id of ids) {
      const obs = combine(
        source.parts.map((part, i) =>
          pickPart(
            part,
            (latest[i] as Map<string, Obs>[]).map((byId) => byId.get(id)),
          ),
        ),
      );
      if (obs) push(result.byEnd, obs);
    }

    // Versiones por informe: las partes que presenta un mismo informe.
    const versions = alternatives.map((list) =>
      list.map((series) => {
        const byId = new Map<string, Obs[]>();
        for (const obsList of series.history.values()) {
          for (const obs of obsList) {
            const id = `${idOf(obs)}|${obs.accn}`;
            const group = byId.get(id);
            if (group) group.push(obs);
            else byId.set(id, [obs]);
          }
        }
        return byId;
      }),
    );
    const versionIds = new Set<string>();
    for (const part of versions)
      for (const byId of part) for (const id of byId.keys()) versionIds.add(id);
    // Las partes de un mismo periodo e informe pueden estar en distintos conceptos: se agrupa por id.
    for (const id of versionIds) {
      const obs = combine(
        source.parts.map((part, i) =>
          pickPart(
            part,
            (versions[i] as Map<string, Obs[]>[]).map((byId) => byId.get(id)?.[0]),
          ),
        ),
      );
      if (obs) push(result.history, obs);
    }

    this.cache.set(key, result);
    return result;
  }
}

/** Dato de una parte entre los de sus conceptos alternativos (en orden): el primero o el mayor. */
function pickPart(part: ConceptPart, candidates: readonly (Obs | undefined)[]): Obs | undefined {
  const present = candidates.filter((obs): obs is Obs => obs !== undefined);
  if (present.length === 0) return undefined;
  if (part.pick === 'largest') {
    return present.reduce((best, obs) => (Math.abs(obs.val) > Math.abs(best.val) ? obs : best));
  }
  return present[0];
}

/**
 * Formularios cuyos datos se usan: los informes periódicos (10-K anual y 10-Q trimestral, con sus
 * variantes `/A` y `T`). La SEC incluye en `companyfacts` datos de otros formularios (por ejemplo,
 * las cuentas de retribución de los directivos de los `DEF 14A`) que no son estados financieros.
 */
const PERIODIC_FORM = /^10-[KQ]/;

function toObs(fact: SecFact): Obs | undefined {
  if (!isRecord(fact) || typeof fact.val !== 'number' || !Number.isFinite(fact.val))
    return undefined;
  if (typeof fact.end !== 'string') return undefined;
  if (typeof fact.form !== 'string' || !PERIODIC_FORM.test(fact.form)) return undefined;
  const e = toDay(fact.end);
  if (Number.isNaN(e)) return undefined;
  let s: number | undefined;
  if (fact.start !== undefined) {
    s = toDay(fact.start);
    if (Number.isNaN(s) || s > e) return undefined;
  }
  return {
    s,
    e,
    val: fact.val,
    accn: typeof fact.accn === 'string' ? fact.accn : '',
    form: typeof fact.form === 'string' ? fact.form : '',
    filed: typeof fact.filed === 'string' ? fact.filed : '',
    fy: typeof fact.fy === 'number' ? fact.fy : undefined,
  };
}

// ---------------------------------------------------------------------------------------------
// Ejercicios fiscales
// ---------------------------------------------------------------------------------------------

/** Un ejercicio fiscal: sus fechas, su año fiscal y los cierres de sus trimestres. */
interface FiscalYear {
  /** Primer día del ejercicio. */
  start: number;
  /** Último día, o `undefined` en el ejercicio en curso (todavía sin informe anual). */
  end: number | undefined;
  /** Duración aproximada en días (la real si el ejercicio está cerrado). */
  length: number;
  /** Año fiscal. */
  label: number;
  /** Cierre de cada trimestre (índices 1 a 4); `undefined` si no hay datos de él. */
  quarterEnd: (number | undefined)[];
}

/** Un valor resuelto de una partida en un periodo, con los datos de los que sale. */
interface Resolved {
  value: number;
  /** `true` si es un cálculo (resta de acumulados, cuarto trimestre...) y no un dato del informe. */
  derived: boolean;
  /** Datos del informe usados (sirven para saber de qué informe sale la fila). */
  sources: Obs[];
}

function mode(values: readonly number[]): number | undefined {
  const counts = new Map<number, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  let best: number | undefined;
  let bestCount = 0;
  for (const [value, count] of counts) {
    if (count > bestCount || (count === bestCount && best !== undefined && value > best)) {
      best = value;
      bestCount = count;
    }
  }
  return best;
}

/** Primer dato de las series (en orden de preferencia) que termina en `end` y cumple `accept`. */
function findObs(
  series: readonly Series[],
  end: number,
  accept: (obs: Obs) => boolean,
): Obs | undefined {
  for (const one of series) {
    for (const obs of one.byEnd.get(end) ?? []) {
      if (accept(obs)) return obs;
    }
  }
  return undefined;
}

/**
 * Primer dato puntual de las series en `day` (o hasta `tolerance` días antes o después), con la
 * posición de su serie en la lista de alternativas.
 */
function findInstantAt(
  series: readonly Series[],
  day: number,
  tolerance = BALANCE_TOLERANCE,
): { obs: Obs; position: number } | undefined {
  for (let delta = 0; delta <= tolerance; delta++) {
    for (const offset of delta === 0 ? [0] : [-delta, delta]) {
      for (const [position, one] of series.entries()) {
        const obs = one.instant.get(day + offset);
        if (obs) return { obs, position };
      }
    }
  }
  return undefined;
}

function findInstant(
  series: readonly Series[],
  day: number,
  tolerance = BALANCE_TOLERANCE,
): Obs | undefined {
  return findInstantAt(series, day, tolerance)?.obs;
}

/** Valor de un dato del informe; las partidas de magnitud positiva se guardan en valor absoluto. */
function resolved(obs: Obs, item: FlowItem): Resolved {
  return { value: item.positive ? Math.abs(obs.val) : obs.val, derived: false, sources: [obs] };
}

// ---------------------------------------------------------------------------------------------
// Partidas
// ---------------------------------------------------------------------------------------------

/** Cómo se obtiene el valor de un trimestre de una partida de un periodo de tiempo. */
type FlowKind = 'flow' | 'eps' | 'average';

interface FlowItem {
  section: 'income' | 'cashflow';
  key: string;
  kind: FlowKind;
  unit: 'currency' | 'perShare' | 'shares';
  concepts: readonly ConceptSource[];
  /** `true` si la partida es una magnitud positiva (gastos y salidas de dinero). */
  positive?: true;
}

/** Partidas por periodo de tiempo (estado de resultados y flujo de efectivo). */
const FLOW_ITEMS: readonly FlowItem[] = [
  ...INCOME_ITEMS.map((item): FlowItem => ({
    section: 'income',
    key: item.key,
    kind: item.unit === 'shares' ? 'average' : item.unit === 'perShare' ? 'eps' : 'flow',
    unit: item.unit,
    concepts: INCOME_CONCEPTS[item.key],
    ...(POSITIVE_MAGNITUDE_ITEMS.has(item.key) ? { positive: true as const } : {}),
  })),
  ...CASHFLOW_ITEMS.filter((item) => !('computed' in item)).map((item): FlowItem => ({
    section: 'cashflow',
    key: item.key,
    // El dividendo por acción se suma como un importe: lo declarado en el año es la suma de lo
    // declarado en cada trimestre.
    kind: 'flow',
    unit: item.unit,
    concepts: CASHFLOW_CONCEPTS[item.key as Exclude<CashflowItemKey, 'freeCashFlow'>],
    ...(POSITIVE_MAGNITUDE_ITEMS.has(item.key) ? { positive: true as const } : {}),
  })),
];

/** Acciones básicas promedio: partida auxiliar para el BPA básico del cuarto trimestre. */
const BASIC_SHARES_ITEM: FlowItem = {
  section: 'income',
  key: '__basicShares',
  kind: 'average',
  unit: 'shares',
  concepts: BASIC_SHARES_CONCEPTS,
};

function emptyValues<K extends string>(items: readonly { key: K }[]): Record<K, number | null> {
  return Object.fromEntries(items.map((item) => [item.key, null])) as Record<K, number | null>;
}

/** Redondea a 4 decimales (los BPA calculados no deben arrastrar ruido de coma flotante). */
function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

/** Quita el ruido de coma flotante de los importes por acción calculados (los demás son enteros). */
function tidy(value: number, item: FlowItem): number {
  return item.unit === 'perShare' ? round4(value) : value;
}

// ---------------------------------------------------------------------------------------------
// Normalizador
// ---------------------------------------------------------------------------------------------

/**
 * Normaliza los hechos contables de la SEC (`companyfacts`) a las partidas de
 * `INCOME_ITEMS`, `BALANCE_ITEMS` y `CASHFLOW_ITEMS`, anuales y trimestrales. Es una función pura.
 *
 * Acepta los hechos de una empresa o de varias (la actual y sus predecesoras, ver
 * `PREDECESSOR_CIKS`): se fusionan y, si el mismo periodo está repetido, gana el informe con
 * `filed` más reciente. Los periodos salen del más reciente al más antiguo.
 *
 * Las reglas completas (alternativas de conceptos por periodo, trimestres a partir de acumulados,
 * cuarto trimestre, BPA, pasivos totales...) están en el README del paquete.
 */
export function normalizeFacts(
  input: SecCompanyFacts | readonly SecCompanyFacts[],
): NormalizedFinancials {
  const inputs = (Array.isArray(input) ? input : [input]).filter(
    (facts): facts is SecCompanyFacts => isRecord(facts) && isRecord(facts.facts),
  );
  const index = new FactIndex(inputs);

  if (!index.hasTaxonomy('us-gaap')) {
    const reason = index.hasTaxonomy('ifrs-full')
      ? IFRS_UNAVAILABLE_REASON
      : NO_FACTS_UNAVAILABLE_REASON;
    return { currency: 'USD', annual: [], quarter: [], unavailable: { reason } };
  }

  const currency = detectCurrency(index);
  const units = { currency, perShare: `${currency}/shares`, shares: 'shares' } as const;
  const lastFiled = index.lastFiled(['us-gaap', 'dei']);

  const flowSeries = new Map<FlowItem, Series[]>();
  for (const item of [...FLOW_ITEMS, BASIC_SHARES_ITEM]) {
    flowSeries.set(
      item,
      item.concepts.map((source) => index.sourceSeries(source, units[item.unit])),
    );
  }
  const balanceSeries = (concepts: readonly string[], unit: string): Series[] =>
    concepts.map((concept) => index.series(concept, unit));

  const filings = primaryPeriods(index, currency);
  const years = fiscalYears(flowSeries, filings);

  const annual: NormalizedStatementRow[] = [];
  const quarter: NormalizedStatementRow[] = [];

  for (const year of years) {
    const rows = buildYear({ year, flowSeries, index, units, balanceSeries, filings });
    if (rows.annual) annual.push(rows.annual);
    quarter.push(...rows.quarters);
  }

  const byEndDesc = (a: NormalizedStatementRow, b: NormalizedStatementRow) =>
    a.periodEnd < b.periodEnd ? 1 : a.periodEnd > b.periodEnd ? -1 : 0;
  annual.sort(byEndDesc);
  quarter.sort(byEndDesc);

  if (annual.length === 0 && quarter.length === 0) {
    const reason =
      years.length === 0 ? NO_ANNUAL_REPORT_UNAVAILABLE_REASON : NO_STATEMENTS_UNAVAILABLE_REASON;
    return { currency, annual, quarter, unavailable: { reason } };
  }
  return {
    currency,
    annual,
    quarter,
    ...(lastFiled ? { lastFiledAt: dayToIso(lastFiled) } : {}),
  };
}

/**
 * Divisa de los importes: la unidad monetaria con más datos entre los activos totales, los ingresos
 * y la utilidad neta. Por defecto, `USD`.
 */
function detectCurrency(index: FactIndex): string {
  const counts = new Map<string, number>();
  const probes = [
    ...BALANCE_CONCEPTS.totalAssets,
    ...INCOME_CONCEPTS.revenue.flatMap(conceptNames),
    ...INCOME_CONCEPTS.netIncome.flatMap(conceptNames),
  ];
  for (const concept of probes) {
    for (const [unit, count] of index.unitCounts('us-gaap', concept)) {
      if (unit === 'shares' || unit === 'pure' || unit.includes('/')) continue;
      counts.set(unit, (counts.get(unit) ?? 0) + count);
    }
  }
  let best = 'USD';
  let bestCount = 0;
  for (const [unit, count] of counts) {
    if (count > bestCount) {
      best = unit;
      bestCount = count;
    }
  }
  return best;
}

/** Periodo principal de un informe: lo que el informe presenta (no los comparativos). */
interface FilingPeriod {
  /** Fin del periodo principal (día). */
  end: number;
  /** Año fiscal que declara el informe. */
  fy: number | undefined;
  form: string;
  /** Día de presentación (`YYYY-MM-DD`). */
  filed: string;
}

/**
 * Para cada informe (número de acceso), el fin de su periodo principal: la fecha más reciente de
 * sus hechos de activos totales, ingresos, utilidad neta y flujo operativo. El resto de fechas de un
 * informe son comparativos de años anteriores.
 */
function primaryPeriods(index: FactIndex, currency: string): Map<string, FilingPeriod> {
  const probes: { concepts: readonly string[]; unit: string }[] = [
    { concepts: BALANCE_CONCEPTS.totalAssets, unit: currency },
    { concepts: INCOME_CONCEPTS.revenue.flatMap(conceptNames), unit: currency },
    { concepts: INCOME_CONCEPTS.netIncome.flatMap(conceptNames), unit: currency },
    { concepts: CASHFLOW_CONCEPTS.operatingCashFlow.flatMap(conceptNames), unit: currency },
  ];
  const result = new Map<string, FilingPeriod>();
  for (const { concepts, unit } of probes) {
    for (const concept of concepts) {
      for (const obs of index.rawObs('us-gaap', concept, unit)) {
        if (obs.accn === '' || (obs.s !== undefined && span(obs) > YEAR_SPAN.max)) continue;
        const previous = result.get(obs.accn);
        if (!previous || obs.e > previous.end) {
          result.set(obs.accn, { end: obs.e, fy: obs.fy, form: obs.form, filed: obs.filed });
        }
      }
    }
  }
  return result;
}

/**
 * Ejercicios fiscales de la empresa, a partir de las duraciones de los datos (no del `fp` de los
 * informes, que describe el informe y no el periodo del dato):
 *
 * - Anual: dato de 350 a 380 días presentado en un formulario 10-K.
 * - Trimestres: dentro de cada ejercicio, los datos de 80 a 100 días y los acumulados que empiezan
 *   en el primer día del ejercicio (a 6 y 9 meses). El cierre de cada trimestre es la fecha en que
 *   terminan.
 * - Además del último ejercicio cerrado, se detecta el ejercicio en curso (sin 10-K todavía) si ya
 *   hay informes trimestrales.
 */
function fiscalYears(
  flowSeries: ReadonlyMap<FlowItem, Series[]>,
  filings: ReadonlyMap<string, FilingPeriod>,
): FiscalYear[] {
  const allObs: Obs[] = [];
  for (const seriesList of flowSeries.values()) {
    for (const series of seriesList) {
      for (const list of series.byEnd.values()) allObs.push(...list);
    }
  }

  // Ejercicios cerrados: por cada fecha de fin con un dato anual de un 10-K, su inicio más común.
  const startsByEnd = new Map<number, number[]>();
  for (const obs of allObs) {
    if (obs.s === undefined || !inSpan(obs, YEAR_SPAN) || !obs.form.startsWith('10-K')) continue;
    const starts = startsByEnd.get(obs.e);
    if (starts) starts.push(obs.s);
    else startsByEnd.set(obs.e, [obs.s]);
  }
  const closed = [...startsByEnd.entries()]
    .map(([end, starts]) => ({ end, start: mode(starts) as number }))
    .sort((a, b) => a.end - b.end);

  const years: FiscalYear[] = closed.map(({ start, end }) => ({
    start,
    end,
    length: end - start + 1,
    label: Number.NaN,
    quarterEnd: [undefined, undefined, undefined, undefined, end],
  }));
  const lastClosedEnd =
    closed.length > 0 ? (closed[closed.length - 1] as { end: number }).end : undefined;
  if (lastClosedEnd !== undefined) {
    // Ejercicio en curso: empieza el día siguiente al último cierre.
    years.push({
      start: lastClosedEnd + 1,
      end: undefined,
      length: 364,
      label: Number.NaN,
      quarterEnd: [undefined, undefined, undefined, undefined, undefined],
    });
  }

  // Cierres de trimestres de cada ejercicio.
  for (const year of years) {
    const limit = year.end ?? year.start + YEAR_SPAN.max;
    const found: number[][] = [[], [], [], [], []];
    for (const obs of allObs) {
      if (obs.s === undefined || obs.e <= year.start || obs.e > limit) continue;
      if (year.end !== undefined && obs.e === year.end) continue;
      const quarterLength = year.length / 4;
      const position = (obs.e - year.start + 1) / quarterLength;
      const k = Math.round(position);
      if (k < 1 || k > 3 || Math.abs(position - k) > 0.3) continue;
      const startsAtYear = Math.abs(obs.s - year.start) <= DATE_TOLERANCE;
      if (startsAtYear || inSpan(obs, QUARTER_SPAN)) (found[k] as number[]).push(obs.e);
    }
    for (const k of [1, 2, 3]) year.quarterEnd[k] = mode(found[k] as number[]);
  }

  assignFiscalYearLabels(years, filings);
  return years;
}

/** Año de calendario de un número de día. */
function calendarYear(day: number): number {
  return new Date(day * MS_PER_DAY).getUTCFullYear();
}

/**
 * Asigna el año fiscal de cada ejercicio. El año fiscal que declara cada informe (`fy`) no es fiable
 * de un año a otro (NVIDIA declaró un año de menos en los informes antiguos), así que solo se usa
 * para fijar la convención de la empresa: el año de calendario del punto medio del ejercicio
 * (estable aunque el cierre de 52/53 semanas caiga a uno u otro lado del 1 de enero) más un
 * desfase, que es el más habitual entre los últimos ejercicios con informes. Sin informes, el año
 * del cierre. Así los años fiscales son consecutivos y sin repetidos.
 */
function assignFiscalYearLabels(
  years: FiscalYear[],
  filings: ReadonlyMap<string, FilingPeriod>,
): void {
  const middle = (year: FiscalYear) =>
    calendarYear((year.start + (year.end ?? year.start + 363)) / 2);
  const declared = years.map((year) => {
    const limit = year.end ?? Number.POSITIVE_INFINITY;
    const votes: number[] = [];
    for (const filing of filings.values()) {
      if (filing.fy !== undefined && filing.end >= year.start && filing.end <= limit) {
        votes.push(filing.fy);
      }
    }
    return mode(votes);
  });
  const recentOffsets = years
    .flatMap((year, i) => {
      const fy = declared[i];
      return fy === undefined ? [] : [fy - middle(year)];
    })
    .slice(-RECENT_YEARS_FOR_LABELS);
  const offset = mode(recentOffsets);
  for (const year of years) {
    year.label =
      offset === undefined ? calendarYear(year.end ?? year.start + 363) : middle(year) + offset;
  }
}

interface BuildYearInput {
  year: FiscalYear;
  flowSeries: ReadonlyMap<FlowItem, Series[]>;
  index: FactIndex;
  units: { currency: string; perShare: string; shares: string };
  balanceSeries: (concepts: readonly string[], unit: string) => Series[];
  filings: ReadonlyMap<string, FilingPeriod>;
}

/** Valores resueltos de una partida de periodo en un ejercicio: el año y cada trimestre (1 a 4). */
interface ResolvedFlow {
  annual: Resolved | undefined;
  quarters: (Resolved | undefined)[];
}

function buildYear(input: BuildYearInput): {
  annual?: NormalizedStatementRow;
  quarters: NormalizedStatementRow[];
} {
  const { year, flowSeries, index, units, balanceSeries, filings } = input;

  // 1. Resolver las partidas de periodo (resultados y flujo): año y trimestres.
  const flows = new Map<FlowItem, ResolvedFlow>();
  for (const item of [...FLOW_ITEMS, BASIC_SHARES_ITEM]) {
    if (item.kind !== 'eps') flows.set(item, resolveFlow(item, flowSeries.get(item) ?? [], year));
  }
  const itemOf = (key: string) =>
    FLOW_ITEMS.find((item) => item.key === key && item.section === 'income');
  const netIncome = flows.get(itemOf('netIncome') as FlowItem);
  const dilutedShares = flows.get(itemOf('sharesDiluted') as FlowItem);
  const basicShares = flows.get(BASIC_SHARES_ITEM);
  for (const item of FLOW_ITEMS) {
    if (item.kind !== 'eps') continue;
    const result = resolveFlow(item, flowSeries.get(item) ?? [], year);
    // BPA de un trimestre sin dato propio (el cuarto): utilidad neta del trimestre entre el promedio
    // de acciones del trimestre. El diluido usa las acciones básicas si no hay diluidas.
    for (let k = 1; k <= 4; k++) {
      if (result.quarters[k]) continue;
      const income = netIncome?.quarters[k];
      const shares =
        item.key === 'epsBasic'
          ? basicShares?.quarters[k]
          : (dilutedShares?.quarters[k] ?? basicShares?.quarters[k]);
      if (income && shares && shares.value > 0) {
        result.quarters[k] = {
          value: round4(income.value / shares.value),
          derived: true,
          sources: [...income.sources, ...shares.sources],
        };
      }
    }
    flows.set(item, result);
  }

  // 2. Armar las filas.
  const rowFor = (
    periodType: 'annual' | 'quarter',
    k: number,
  ): NormalizedStatementRow | undefined => {
    const periodEndDay = k === 4 ? year.end : year.quarterEnd[k];
    if (periodEndDay === undefined) return undefined;
    const isAnnual = periodType === 'annual';

    const income = emptyValues(INCOME_ITEMS) as Record<string, number | null>;
    const cashflow = emptyValues(CASHFLOW_ITEMS) as Record<string, number | null>;
    const balance = emptyValues(BALANCE_ITEMS) as Record<string, number | null>;
    const sources: Obs[] = [];
    let derived = false;
    let flowValues = 0;

    for (const item of FLOW_ITEMS) {
      const result = flows.get(item);
      const value = isAnnual ? result?.annual : result?.quarters[k];
      if (!value) continue;
      const target = item.section === 'income' ? income : cashflow;
      target[item.key] = value.value;
      sources.push(...value.sources);
      if (value.derived) derived = true;
      flowValues++;
    }
    if (!isAnnual && flowValues === 0) return undefined;

    Object.assign(
      balance,
      resolveBalance({ index, units, balanceSeries, day: periodEndDay, sources }),
    );
    // Acciones de la portada: solo si concuerdan con el promedio de acciones del periodo.
    if (balance.sharesOutstanding === null) {
      const cover = coverShares(index, filings, periodEndDay);
      const reference =
        income.sharesDiluted ?? (isAnnual ? basicShares?.annual : basicShares?.quarters[k])?.value;
      if (
        cover !== undefined &&
        reference !== undefined &&
        reference !== null &&
        Math.abs(cover.value / reference - 1) <= COVER_SHARES_TOLERANCE
      ) {
        balance.sharesOutstanding = cover.value;
        sources.push(...cover.sources);
      }
    }

    const operating = cashflow.operatingCashFlow;
    const capex = cashflow.capex;
    if (typeof operating === 'number' && typeof capex === 'number') {
      cashflow.freeCashFlow = operating - capex;
    }

    const hasAnyValue = [income, cashflow, balance].some((section) =>
      Object.values(section).some((value) => value !== null),
    );
    if (!hasAnyValue) return undefined;

    const source =
      originFiling(filings, periodEndDay, k === 4 ? /^10-K/ : /^10-Q/) ?? latestSource(sources);
    const row: NormalizedStatementRow = {
      periodType,
      fiscalYear: year.label,
      fiscalPeriod: isAnnual ? 'FY' : (`Q${k}` as 'Q1' | 'Q2' | 'Q3' | 'Q4'),
      periodEnd: fromDay(periodEndDay),
      ...(source?.form ? { form: source.form } : {}),
      ...(source?.filed ? { filedAt: dayToIso(source.filed) } : {}),
      ...(source?.accn ? { accession: source.accn } : {}),
      derived: !isAnnual && derived,
      income: income as IncomeValues,
      balance: balance as BalanceValues,
      cashflow: cashflow as CashflowValues,
    };
    return row;
  };

  const annualRow = year.end === undefined ? undefined : rowFor('annual', 4);
  const quarters: NormalizedStatementRow[] = [];
  for (let k = 1; k <= 4; k++) {
    const row = rowFor('quarter', k);
    if (row) quarters.push(row);
  }
  // El balance del cuarto trimestre es, por definición, el del cierre del año.
  const fourth = quarters.find((q) => q.fiscalPeriod === 'Q4');
  if (annualRow && fourth) fourth.balance = { ...annualRow.balance };
  return { ...(annualRow ? { annual: annualRow } : {}), quarters };
}

/** Informe del que sale una fila. */
interface Origin {
  accn: string;
  form: string;
  filed: string;
}

/**
 * Informe que presenta un periodo: el 10-K (anual y cuarto trimestre) o el 10-Q cuyo periodo
 * principal termina en esa fecha (el más reciente si hay enmiendas). Es el informe "de origen" aunque
 * los valores vengan de uno posterior que los repite como comparativos o los reexpresa.
 */
function originFiling(
  filings: ReadonlyMap<string, FilingPeriod>,
  day: number,
  formPattern: RegExp,
): Origin | undefined {
  let best: Origin | undefined;
  for (const [accn, filing] of filings) {
    if (Math.abs(filing.end - day) > DATE_TOLERANCE || !formPattern.test(filing.form)) continue;
    if (!best || filing.filed > best.filed || (filing.filed === best.filed && accn > best.accn)) {
      best = { accn, form: filing.form, filed: filing.filed };
    }
  }
  return best;
}

/** Si no hay informe de origen: el de `filed` más reciente entre los datos que usa la fila. */
function latestSource(sources: readonly Obs[]): Origin | undefined {
  let best: Obs | undefined;
  for (const obs of sources) {
    if (!best || isNewer(obs, best)) best = obs;
  }
  return best && { accn: best.accn, form: best.form, filed: best.filed };
}

/**
 * Resuelve una partida de periodo en un ejercicio: el valor del año y el de cada trimestre.
 *
 * - Año: dato de 350 a 380 días que termina en el cierre del ejercicio.
 * - Trimestre: el dato de 80 a 100 días que termina en el cierre del trimestre; si no hay, se
 *   calcula con los acumulados (ver {@link deriveQuarter}).
 * - Para cada periodo se toma el primer concepto de la lista que tenga valor en ESE periodo.
 */
function resolveFlow(item: FlowItem, series: readonly Series[], year: FiscalYear): ResolvedFlow {
  const result: ResolvedFlow = {
    annual: undefined,
    quarters: [undefined, undefined, undefined, undefined, undefined],
  };
  if (year.end !== undefined) {
    const annual = findObs(series, year.end, (obs) => inSpan(obs, YEAR_SPAN));
    if (annual) result.annual = resolved(annual, item);
  }

  // Acumulado desde el inicio del ejercicio hasta el cierre de cada trimestre (índice 1 a 4).
  const cumulative: (Resolved | undefined)[] = [
    undefined,
    undefined,
    undefined,
    undefined,
    result.annual,
  ];
  for (let k = 1; k <= 3; k++) {
    const end = year.quarterEnd[k];
    if (end === undefined) continue;
    const expected = (year.length / 4) * k;
    const obs = findObs(
      series,
      end,
      (o) =>
        o.s !== undefined &&
        Math.abs(o.s - year.start) <= DATE_TOLERANCE &&
        Math.abs(span(o) - expected) <= 20,
    );
    if (obs) cumulative[k] = resolved(obs, item);
  }

  for (let k = 1; k <= 4; k++) {
    const end = year.quarterEnd[k];
    if (end === undefined) continue;
    const previousEnd = k === 1 ? year.start - 1 : year.quarterEnd[k - 1];
    const single = findObs(
      series,
      end,
      (o) =>
        inSpan(o, QUARTER_SPAN) &&
        (previousEnd === undefined ||
          Math.abs((o.s as number) - (previousEnd + 1)) <= DATE_TOLERANCE),
    );
    if (single) {
      result.quarters[k] = resolved(single, item);
      continue;
    }
    if (k === 4) {
      // El año de referencia del T4 es el de la misma "edición" que los tres primeros trimestres.
      for (const annual of annualCandidates(series, item, year.end as number, result.quarters)) {
        cumulative[4] = annual;
        result.quarters[4] = deriveQuarter(item, 4, year, cumulative, result.quarters);
        if (result.quarters[4]) break;
      }
      continue;
    }
    result.quarters[k] = deriveQuarter(item, k, year, cumulative, result.quarters);
  }
  fillMissingQuarters(item, year, cumulative, result);
  return result;
}

/**
 * Un trimestre intermedio que ni trae su dato ni sale del acumulado hasta él, pero sí de los
 * siguientes: trimestre k = acumulado hasta k + 1 − trimestre k + 1 − trimestres anteriores. Es el
 * caso de un dividendo por acción que la empresa declara solo en algunos trimestres (Caterpillar no
 * declara nada en el primero: no hay dato del T1, pero sí el acumulado a seis meses y el T2).
 */
function fillMissingQuarters(
  item: FlowItem,
  year: FiscalYear,
  cumulative: readonly (Resolved | undefined)[],
  result: ResolvedFlow,
): void {
  if (item.kind !== 'flow') return;
  for (let k = 1; k <= 3; k++) {
    if (result.quarters[k] || year.quarterEnd[k] === undefined) continue;
    const next = result.quarters[k + 1];
    const through = cumulative[k + 1];
    const earlier = result.quarters.slice(1, k);
    if (!next || !through || earlier.some((q) => q === undefined)) continue;
    const sum = (earlier as Resolved[]).reduce((total, q) => total + q.value, 0);
    const value = tidy(through.value - next.value - sum, item);
    if (!isPlausible(item, value, [...earlier, next])) continue;
    result.quarters[k] = {
      value,
      derived: true,
      sources: [
        ...through.sources,
        ...next.sources,
        ...(earlier as Resolved[]).flatMap((q) => q.sources),
      ],
    };
  }
}

/**
 * Valores anuales con los que calcular el cuarto trimestre (año − T1 − T2 − T3), por orden de
 * preferencia. Las cifras de un año se reexpresan a veces en un 10-K posterior (los años
 * comparativos) pero los trimestres siguen como se publicaron; restar el año reexpresado de los
 * trimestres originales deformaría el T4. Por eso el primer candidato es la primera versión del año
 * presentada en la fecha del último de los tres trimestres o después de ella (la edición coherente
 * con ellos); si no hay, la más reciente.
 *
 * Los importes por acción y las acciones tienen además un riesgo mayor: un split puede cambiar el
 * año en un 10-K posterior sin que cambien los trimestres. Para esas partidas, si el primer
 * candidato da un trimestre implausible (ver {@link isPlausible}), se prueban las demás versiones
 * del año, de la más antigua a la más reciente. Si ninguna sirve, el T4 queda sin dato.
 */
function annualCandidates(
  series: readonly Series[],
  item: FlowItem,
  end: number,
  quarters: readonly (Resolved | undefined)[],
): Resolved[] {
  const earlier = quarters.slice(1, 4);
  const complete = earlier.length === 3 && earlier.every((q) => q !== undefined);
  for (const one of series) {
    let versions = (one.history.get(end) ?? []).filter((obs) => inSpan(obs, YEAR_SPAN));
    // Sin versiones por informe (una suma de partes presentadas en informes distintos): la más reciente.
    if (versions.length === 0) {
      versions = (one.byEnd.get(end) ?? []).filter((obs) => inSpan(obs, YEAR_SPAN));
    }
    if (versions.length === 0) continue;
    const sorted = [...versions].sort((a, b) => (isNewer(a, b) ? 1 : -1));
    if (!complete) return [resolved(sorted[sorted.length - 1] as Obs, item)];

    const notBefore = (earlier as Resolved[])
      .flatMap((q) => q.sources)
      .reduce((latest, obs) => (obs.filed > latest ? obs.filed : latest), '');
    const preferred =
      sorted.find((obs) => obs.filed >= notBefore) ?? (sorted[sorted.length - 1] as Obs);
    const ordered = [preferred];
    if (item.unit !== 'currency') ordered.push(...sorted.filter((obs) => obs !== preferred));
    return ordered.map((obs) => resolved(obs, item));
  }
  return [];
}

/**
 * Comprueba que un trimestre calculado con importes por acción o acciones es verosímil frente a los
 * trimestres que sí tienen dato. Detecta la mezcla de cifras anteriores y posteriores a un split:
 *
 * - Acciones promedio: entre la mitad y el doble de la mediana de los demás trimestres.
 * - Dividendo por acción: no negativo y como mucho el triple del mayor de los demás trimestres.
 *
 * Los importes en la divisa no se comprueban (un trimestre puede ser, legítimamente, negativo).
 */
function isPlausible(
  item: FlowItem,
  value: number,
  quarters: readonly (Resolved | undefined)[],
): boolean {
  const others = quarters.flatMap((q) => (q ? [q.value] : []));
  if (item.kind === 'average') {
    if (value <= 0) return false;
    if (others.length === 0) return true;
    const sorted = [...others].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)] as number;
    return value >= median / 2 && value <= median * 2;
  }
  if (item.unit === 'perShare') {
    if (others.length === 0) return true;
    return value >= 0 && value <= 3 * Math.max(...others.map(Math.abs)) + 1e-9;
  }
  return true;
}

/**
 * Calcula un trimestre que no trae su propio dato, a partir de los acumulados del ejercicio:
 *
 * - Importes (`flow`): trimestre k = acumulado hasta k − trimestres anteriores. El T4 es el año
 *   completo (10-K) − T1 − T2 − T3. Si falta algún trimestre anterior pero hay acumulado hasta k − 1,
 *   se resta ese.
 * - Promedios (`average`, acciones): promedio ponderado por días. El promedio acumulado hasta k es
 *   la media de los trimestres ponderada por sus días, así que el del trimestre k sale de despejarlo.
 * - BPA (`eps`): no se puede restar (las acciones cambian); lo calcula el llamador como utilidad
 *   neta del trimestre entre sus acciones.
 */
function deriveQuarter(
  item: FlowItem,
  k: number,
  year: FiscalYear,
  cumulative: readonly (Resolved | undefined)[],
  quarters: readonly (Resolved | undefined)[],
): Resolved | undefined {
  const current = cumulative[k];
  if (!current || item.kind === 'eps') return undefined;

  const earlier = quarters.slice(1, k);
  const allEarlier =
    earlier.length === k - 1 && earlier.every((q): q is Resolved => q !== undefined);

  if (item.kind === 'flow') {
    let derived: Resolved | undefined;
    if (allEarlier) {
      const sum = (earlier as Resolved[]).reduce((total, q) => total + q.value, 0);
      derived = {
        value: tidy(current.value - sum, item),
        derived: true,
        sources: [...current.sources, ...(earlier as Resolved[]).flatMap((q) => q.sources)],
      };
    } else {
      const previous = cumulative[k - 1];
      if (k > 1 && previous) {
        derived = {
          value: tidy(current.value - previous.value, item),
          derived: true,
          sources: [...current.sources, ...previous.sources],
        };
      }
    }
    return derived && isPlausible(item, derived.value, quarters.slice(1, k)) ? derived : undefined;
  }

  // Promedio ponderado por días.
  if (!allEarlier) return undefined;
  const quarterEnd = year.quarterEnd[k] as number;
  const days = (i: number) =>
    (year.quarterEnd[i] as number) -
    (i === 1 ? year.start - 1 : (year.quarterEnd[i - 1] as number));
  let weighted = current.value * (quarterEnd - year.start + 1);
  for (let i = 1; i < k; i++) weighted -= (quarters[i] as Resolved).value * days(i);
  const value = weighted / days(k);
  if (!Number.isFinite(value) || !isPlausible(item, value, quarters.slice(1, k))) return undefined;
  return {
    value: Math.round(value),
    derived: true,
    sources: [...current.sources, ...(earlier as Resolved[]).flatMap((q) => q.sources)],
  };
}

interface BalanceInput {
  index: FactIndex;
  units: { currency: string; perShare: string; shares: string };
  balanceSeries: (concepts: readonly string[], unit: string) => Series[];
  day: number;
  /** Se le añaden los datos usados. */
  sources: Obs[];
}

/** Partidas del balance a una fecha de cierre. */
function resolveBalance(input: BalanceInput): Record<string, number | null> {
  const { units, balanceSeries, day, sources } = input;
  const values = emptyValues(BALANCE_ITEMS) as Record<string, number | null>;

  for (const item of BALANCE_ITEMS) {
    const unit = item.unit === 'shares' ? units.shares : units.currency;
    const obs = findInstant(balanceSeries(BALANCE_CONCEPTS[item.key], unit), day);
    if (obs) {
      values[item.key] = obs.val;
      sources.push(obs);
    }
  }

  resolveDebt(input, values);
  resolveEquity(input, values);

  const totalAssets = values.totalAssets;
  if (values.totalLiabilities === null && typeof totalAssets === 'number') {
    const liabilities = computeLiabilities(
      totalAssets,
      balanceSeries,
      units.currency,
      day,
      sources,
    );
    if (liabilities !== null) values.totalLiabilities = liabilities;
  }
  return values;
}

/**
 * Capital contable de la matriz. Si la empresa solo declara el total con participaciones no
 * controladoras (AT&T: 122 754 M con 15 979 M de minoritarios), se le restan los minoritarios que
 * declare, para que sea siempre el capital de los accionistas de la matriz (como la utilidad neta que
 * se le compara). Sin minoritarios declarados, queda el total.
 */
function resolveEquity(input: BalanceInput, values: Record<string, number | null>): void {
  const { units, balanceSeries, day, sources } = input;
  const found = findInstantAt(balanceSeries(BALANCE_CONCEPTS.equity, units.currency), day);
  // La posición 0 es `StockholdersEquity` (la matriz); las demás son el total con minoritarios.
  if (!found || found.position === 0) return;
  const minority = findInstant(
    balanceSeries(LIABILITIES_FALLBACK.minorityInterest, units.currency),
    day,
  );
  if (minority && minority.val > 0 && minority.val < found.obs.val) {
    values.equity = found.obs.val - minority.val;
    sources.push(minority);
  }
}

/**
 * Deuda a corto y a largo plazo de un cierre, sin contar nada dos veces.
 *
 * - `shortTermDebt`: el agregado `DebtCurrent` (ya resuelto en el bucle general) o, si el periodo no
 *   lo trae, la suma del vencimiento corriente de la deuda a largo plazo y de los préstamos a corto
 *   plazo que existan (ver `SHORT_TERM_DEBT_PARTS`). Sin ninguna parte, `null` (no 0).
 * - `longTermDebt`: solo la parte no corriente. Si el concepto resuelto incluye el vencimiento
 *   corriente (`LongTermDebt`) y la empresa declara ese vencimiento, se le resta.
 */
function resolveDebt(input: BalanceInput, values: Record<string, number | null>): void {
  const { units, balanceSeries, day, sources } = input;
  const currency = units.currency;

  if (values.shortTermDebt === null) {
    const parts = [
      findInstant(balanceSeries(SHORT_TERM_DEBT_PARTS.currentPortion, currency), day),
      findInstant(balanceSeries(SHORT_TERM_DEBT_PARTS.borrowings, currency), day),
    ].filter((obs): obs is Obs => obs !== undefined);
    if (parts.length > 0) {
      values.shortTermDebt = parts.reduce((total, obs) => total + obs.val, 0);
      sources.push(...parts);
    }
  }

  const concepts = BALANCE_CONCEPTS.longTermDebt;
  const found = findInstantAt(balanceSeries(concepts, currency), day);
  if (found && LONG_TERM_DEBT_INCLUDING_CURRENT.has(concepts[found.position] as string)) {
    const current = findInstant(balanceSeries(SHORT_TERM_DEBT_PARTS.currentPortion, currency), day);
    if (current && current.val >= 0 && current.val <= found.obs.val) {
      values.longTermDebt = found.obs.val - current.val;
      sources.push(current);
    }
  }
}

/**
 * Pasivos totales para las empresas que no declaran `Liabilities` (Walmart, Accenture): activos
 * totales − capital contable total (con minoritarios) − patrimonio temporal. `null` si falta el
 * capital contable o el resultado no tiene sentido (negativo o mayor que los activos).
 */
function computeLiabilities(
  totalAssets: number,
  balanceSeries: (concepts: readonly string[], unit: string) => Series[],
  currency: string,
  day: number,
  sources: Obs[],
): number | null {
  const pick = (concepts: readonly string[]): Obs | undefined =>
    findInstant(balanceSeries(concepts, currency), day);
  const used: Obs[] = [];
  const take = (obs: Obs | undefined): number | undefined => {
    if (obs) used.push(obs);
    return obs?.val;
  };

  let totalEquity = take(pick(LIABILITIES_FALLBACK.equityIncludingNoncontrolling));
  if (totalEquity === undefined) {
    const parent = take(pick(LIABILITIES_FALLBACK.parentEquity));
    if (parent === undefined) return null;
    totalEquity = parent + (take(pick(LIABILITIES_FALLBACK.minorityInterest)) ?? 0);
  }

  let temporary = take(pick(LIABILITIES_FALLBACK.temporaryEquityTotal));
  if (temporary === undefined) {
    temporary = 0;
    for (const concept of LIABILITIES_FALLBACK.temporaryEquityParts) {
      temporary += take(pick([concept])) ?? 0;
    }
  }

  const liabilities = totalAssets - totalEquity - temporary;
  if (liabilities < 0 || liabilities > totalAssets) return null;
  sources.push(...used);
  return liabilities;
}

/**
 * Acciones en circulación de la portada del informe cuyo periodo principal termina en `day` (o
 * cerca). Si el informe declara varios valores distintos (varias clases de acciones), no se usa.
 */
function coverShares(
  index: FactIndex,
  filings: ReadonlyMap<string, FilingPeriod>,
  day: number,
): { value: number; sources: Obs[] } | undefined {
  const candidates = new Map<string, Obs[]>();
  for (const obs of index.rawObs('dei', DEI_SHARES_CONCEPT, 'shares')) {
    const filing = filings.get(obs.accn);
    if (!filing || Math.abs(filing.end - day) > BALANCE_TOLERANCE) continue;
    const list = candidates.get(obs.accn);
    if (list) list.push(obs);
    else candidates.set(obs.accn, [obs]);
  }
  let best: Obs[] | undefined;
  for (const list of candidates.values()) {
    if (new Set(list.map((obs) => obs.val)).size !== 1) continue;
    const first = list[0] as Obs;
    if (!best || isNewer(first, best[0] as Obs)) best = [first];
  }
  const obs = best?.[0];
  return obs ? { value: obs.val, sources: [obs] } : undefined;
}
