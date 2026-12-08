/**
 * Formas de las respuestas de la SEC (EDGAR) que usa el paquete. Solo se describen los campos que se
 * leen; la SEC trae más.
 */

/** Un dato de un concepto contable en `companyfacts`. */
export interface SecFact {
  /** Inicio del periodo (`YYYY-MM-DD`). Falta en los datos "puntuales" (balance). */
  start?: string;
  /** Fin del periodo, o la fecha del dato puntual (`YYYY-MM-DD`). */
  end: string;
  /** Valor, en la unidad del grupo (`USD`, `shares`, `USD/shares`...). */
  val: number;
  /** Número de acceso del informe que presenta el dato. */
  accn?: string;
  /** Año fiscal del INFORME que lo presenta (no del periodo del dato). */
  fy?: number;
  /** Periodo fiscal del INFORME que lo presenta (`FY`, `Q1`...; no del periodo del dato). */
  fp?: string;
  /** Formulario que lo presenta (`10-K`, `10-Q`...). */
  form?: string;
  /** Día en que se presentó el informe (`YYYY-MM-DD`). */
  filed?: string;
  /** Marco de calendario que asigna la SEC (`CY2025Q4`...). */
  frame?: string;
}

/** Un concepto contable de `companyfacts`: sus datos agrupados por unidad. */
export interface SecConcept {
  label?: string | null;
  description?: string | null;
  units?: Record<string, SecFact[]>;
}

/** Respuesta de `data.sec.gov/api/xbrl/companyfacts/CIK##########.json`. */
export interface SecCompanyFacts {
  /** Número CIK (sin ceros a la izquierda). */
  cik?: number | string;
  /** Razón social. */
  entityName?: string;
  /** Conceptos por taxonomía (`us-gaap`, `dei`, `ifrs-full`...). */
  facts?: Record<string, Record<string, SecConcept>>;
}

/** Informes recientes de `submissions`, en columnas paralelas (el formato de la SEC). */
export interface SecRecentFilings {
  accessionNumber?: string[];
  filingDate?: string[];
  reportDate?: string[];
  acceptanceDateTime?: string[];
  form?: string[];
}

/** Respuesta de `data.sec.gov/submissions/CIK##########.json`. */
export interface SecSubmissions {
  cik?: string | number;
  name?: string;
  sic?: string | number | null;
  sicDescription?: string | null;
  fiscalYearEnd?: string | null;
  stateOfIncorporation?: string | null;
  stateOfIncorporationDescription?: string | null;
  website?: string | null;
  investorWebsite?: string | null;
  tickers?: string[];
  exchanges?: string[];
  filings?: {
    recent?: SecRecentFilings;
  };
}

/** Entrada de `www.sec.gov/files/company_tickers.json`. */
export interface SecTickerEntry {
  cik_str?: number | string;
  ticker?: string;
  title?: string;
}
