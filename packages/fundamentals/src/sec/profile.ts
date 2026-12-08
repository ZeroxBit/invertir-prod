import type { CompanyProfile } from '@invertir/shared';

import { isRecord, toText } from '../internal/http';
import { padCik } from './tickers';
import type { SecSubmissions } from './types';

/** Formularios periódicos (los que traen estados financieros) para detectar informes nuevos. */
const PERIODIC_FORM = /^10-[KQ]/;

/** Último informe periódico (10-K o 10-Q) presentado por la empresa, según `submissions`. */
export interface LatestFiling {
  /** Formulario (`10-K`, `10-Q`, `10-K/A`...). */
  form: string;
  /** Día en que se presentó (`YYYY-MM-DD`). */
  filingDate: string;
  /** Instante en que la SEC lo aceptó (ISO 8601), si se conoce. */
  acceptedAt?: string;
  /** Fin del periodo que cubre (`YYYY-MM-DD`), si se conoce. */
  reportDate?: string;
  /** Número de acceso. */
  accession?: string;
}

/** Perfil de la empresa y último informe periódico, a partir de `submissions`. */
export interface SecCompanyInfo {
  /** Datos de la ficha de la SEC. Sin industria, acciones ni capitalización: esos salen de Finnhub. */
  profile: CompanyProfile;
  /** Último 10-K o 10-Q de la lista de informes recientes, o `undefined` si no hay ninguno. */
  latestFiling?: LatestFiling;
}

/**
 * Perfil de la empresa a partir de la ficha de la SEC (`submissions`): razón social, código SIC y su
 * descripción, cierre del año fiscal (`MMDD`), estado de incorporación y sitio web (la SEC lo deja
 * vacío en muchas empresas: entonces no se informa). Además, el último informe periódico, para
 * detectar informes nuevos.
 *
 * @returns `undefined` si la ficha no tiene CIK o nombre.
 */
export function parseSubmissions(
  input: SecSubmissions | null | undefined,
): SecCompanyInfo | undefined {
  if (!isRecord(input)) return undefined;
  const submissions: SecSubmissions = input;
  const cik = submissions.cik == null ? undefined : padCik(submissions.cik);
  const legalName = toText(submissions.name);
  if (cik === undefined || legalName === undefined) return undefined;

  const profile: CompanyProfile = { cik, legalName };
  const sicCode = submissions.sic == null ? undefined : toText(String(submissions.sic));
  if (sicCode) profile.sicCode = sicCode;
  const sicDescription = toText(submissions.sicDescription);
  if (sicDescription) profile.sicDescription = sicDescription;
  const fiscalYearEnd = toText(submissions.fiscalYearEnd);
  if (fiscalYearEnd && /^\d{4}$/.test(fiscalYearEnd)) profile.fiscalYearEnd = fiscalYearEnd;
  const state = toText(submissions.stateOfIncorporation);
  if (state) profile.stateOfIncorporation = state;
  const website = toText(submissions.website) ?? toText(submissions.investorWebsite);
  if (website) profile.website = website;

  const latestFiling = findLatestFiling(submissions);
  return { profile, ...(latestFiling ? { latestFiling } : {}) };
}

function findLatestFiling(submissions: SecSubmissions): LatestFiling | undefined {
  const recent = submissions.filings?.recent;
  if (!isRecord(recent) || !Array.isArray(recent.form)) return undefined;
  const text = (list: unknown, i: number): string | undefined =>
    Array.isArray(list) ? toText(list[i]) : undefined;

  let best: LatestFiling | undefined;
  for (let i = 0; i < recent.form.length; i++) {
    const form = text(recent.form, i);
    const filingDate = text(recent.filingDate, i);
    if (!form || !filingDate || !PERIODIC_FORM.test(form)) continue;
    if (best && filingDate <= best.filingDate) continue;
    const acceptedAt = text(recent.acceptanceDateTime, i);
    const reportDate = text(recent.reportDate, i);
    const accession = text(recent.accessionNumber, i);
    best = {
      form,
      filingDate,
      ...(acceptedAt ? { acceptedAt } : {}),
      ...(reportDate ? { reportDate } : {}),
      ...(accession ? { accession } : {}),
    };
  }
  return best;
}
