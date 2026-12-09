#!/usr/bin/env node
/**
 * Recorta las capturas reales de la SEC y de Finnhub para usarlas como fixtures de los tests.
 *
 * Las respuestas reales de `companyfacts` pesan de 1 a 8 MB cada una (45 MB las doce empresas
 * de prueba). Este script deja solo lo que usa el paquete:
 *
 * - `companyfacts`: los conceptos us-gaap de `src/sec/concepts.ts` (partidas, alternativas, sumas de
 *   partes, deuda, pasivos, acciones promedio), unos pocos más que citan los tests y
 *   `dei:EntityCommonStockSharesOutstanding`; sin etiquetas ni descripciones; sin el campo `frame`;
 *   y solo los datos que terminan en los últimos N ejercicios (por defecto 7).
 *   La taxonomía `ifrs-full` (empresas como TSM) se reduce a unos pocos conceptos.
 * - `submissions`: la ficha de la empresa y los informes periódicos recientes (10-K, 10-Q) más los
 *   últimos informes de cualquier tipo.
 * - `company_tickers.json`: solo las empresas de prueba (más unas cuantas con clases de acciones).
 * - Finnhub: las respuestas tal cual, salvo `series` de `/stock/metric` (la serie histórica), que
 *   queda en los últimos 8 trimestres y 3 años de unas pocas series.
 *
 * Uso (desde `packages/fundamentals`, después de `pnpm build`, que genera `dist/`):
 *
 *   node scripts/trim-fixtures.mjs <carpeta-de-capturas> [--out test/fixtures] [--years 7]
 *
 * La carpeta de capturas tiene la forma que descargan los clientes:
 *
 *   sec/company_tickers.json
 *   sec/facts_<SIMBOLO>.json          (XOM_anterior para el CIK predecesor de XOM)
 *   sec/submissions_<SIMBOLO>.json
 *   finnhub/<endpoint>_<SIMBOLO>.json  (profile2, metric, earnings, calendar, recommendation)
 *
 * Salida: los `companyfacts` recortados se guardan comprimidos (`facts_<SIMBOLO>.json.gz`, JSON en
 * una línea): formateados con Prettier (que `pnpm format:check` exige a todo `.json`) ocuparían
 * unos 7 MB, y comprimidos unos 0,5 MB. El resto (tickers, `submissions`, Finnhub) son JSON normal,
 * formateado con Prettier. Para leer uno: `gunzip -c test/fixtures/sec/facts_AAPL.json.gz | jq .`
 * Ver el README del paquete.
 */
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const conceptsPath = join(packageDir, 'dist', 'sec', 'concepts.js');
if (!existsSync(conceptsPath)) {
  console.error('Falta dist/: ejecuta antes `pnpm build` en packages/fundamentals.');
  process.exit(1);
}
const concepts = (await import(conceptsPath)).default;

// --- argumentos -----------------------------------------------------------------------------
const args = process.argv.slice(2);
const positional = [];
const options = { out: join(packageDir, 'test', 'fixtures'), years: 7 };
for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === '--out') options.out = resolve(args[++i]);
  else if (arg === '--years') options.years = Number(args[++i]);
  else positional.push(arg);
}
if (positional.length !== 1 || !Number.isFinite(options.years) || options.years < 1) {
  console.error(
    'Uso: node scripts/trim-fixtures.mjs <carpeta-de-capturas> [--out <carpeta>] [--years 7]',
  );
  process.exit(1);
}
const input = resolve(positional[0]);

// --- qué se conserva ------------------------------------------------------------------------
/**
 * Conceptos que el normalizador no usa pero los tests de validación contra Finnhub citan para
 * explicar una diferencia: los arrendamientos financieros (Finnhub los suma a la deuda).
 */
const EXPLANATION_CONCEPTS = [
  'FinanceLeaseLiability',
  'FinanceLeaseLiabilityCurrent',
  'FinanceLeaseLiabilityNoncurrent',
];
const keptConcepts = new Set([...concepts.allConceptNames(), ...EXPLANATION_CONCEPTS]);
const keptDei = new Set([concepts.DEI_SHARES_CONCEPT]);
const keptIfrs = new Set(['Revenue', 'ProfitLoss', 'Assets']);
/** Fixtures de Finnhub inventadas a mano, que este script no borra ni regenera. */
const INVENTED_FINNHUB_FIXTURES = /^(?:(?:news|company-news)_.*|calendar_market)\.json$/;

const keptFields = ['start', 'end', 'val', 'accn', 'fy', 'fp', 'form', 'filed'];

const DAY = 86_400_000;
const toMs = (iso) => Date.parse(`${iso}T00:00:00Z`);

/** Último fin de periodo de los datos de los informes periódicos (ignora la fecha de portada de `dei`). */
function latestPeriodEnd(facts) {
  let latest = 0;
  for (const name of [
    'Assets',
    'Revenues',
    'NetIncomeLoss',
    'RevenueFromContractWithCustomerExcludingAssessedTax',
  ]) {
    for (const list of Object.values(facts['us-gaap']?.[name]?.units ?? {})) {
      for (const fact of list) latest = Math.max(latest, toMs(fact.end));
    }
  }
  return latest;
}

function trimFacts(raw, cutoffMs) {
  const out = { cik: raw.cik, entityName: raw.entityName, facts: {} };
  const keep = (taxonomy, names, filterByDate) => {
    const source = raw.facts?.[taxonomy];
    if (!source) return;
    out.facts[taxonomy] = {};
    for (const name of names) {
      const concept = source[name];
      if (!concept) continue;
      const units = {};
      for (const [unit, list] of Object.entries(concept.units ?? {})) {
        const kept = list
          .filter((fact) => !filterByDate || toMs(fact.end) >= cutoffMs)
          .map((fact) =>
            Object.fromEntries(keptFields.filter((f) => f in fact).map((f) => [f, fact[f]])),
          );
        if (kept.length > 0) units[unit] = kept;
      }
      if (Object.keys(units).length > 0) out.facts[taxonomy][name] = { units };
    }
  };
  if (raw.facts?.['us-gaap']) {
    keep('us-gaap', keptConcepts, true);
    keep('dei', keptDei, true);
  } else {
    keep('ifrs-full', keptIfrs, true);
    keep('dei', keptDei, true);
  }
  return out;
}

function trimSubmissions(raw) {
  const recent = raw.filings?.recent ?? {};
  const columns = Object.keys(recent);
  const forms = recent.form ?? [];
  const wanted = [];
  let periodic = 0;
  for (let i = 0; i < forms.length; i++) {
    if (i < 15 || (/^10-[KQ]/.test(forms[i]) && periodic < 12)) wanted.push(i);
    if (/^10-[KQ]/.test(forms[i])) periodic++;
  }
  const trimmed = {};
  for (const column of columns) trimmed[column] = wanted.map((i) => recent[column][i]);
  const { addresses: _addresses, filings: _filings, ...company } = raw;
  return { ...company, filings: { recent: trimmed, files: [] } };
}

const keptTickers = new Set([
  'AMD',
  'KO',
  'PFE',
  'T',
  'CAT',
  'AAPL',
  'MSFT',
  'NVDA',
  'JPM',
  'WMT',
  'XOM',
  'ACN',
  'RIVN',
  'O',
  'BRK-B',
  'BRK-A',
  'TSM',
  'GOOGL',
  'GOOG',
  'BF-B',
  'SPY',
]);

function trimTickers(raw) {
  const out = {};
  let next = 0;
  for (const row of Object.values(raw)) {
    if (keptTickers.has(row.ticker)) out[String(next++)] = row;
  }
  return out;
}

// --- proceso --------------------------------------------------------------------------------
const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
const written = [];
/** Ficheros JSON normales: se formatean con Prettier al final. */
const toFormat = [];
function write(relative, data, { compress = false } = {}) {
  const path = join(options.out, compress ? `${relative}.gz` : relative);
  mkdirSync(dirname(path), { recursive: true });
  if (compress) {
    // `mtime` fijo (gzipSync no escribe fecha): la misma entrada da siempre los mismos bytes.
    writeFileSync(path, gzipSync(`${JSON.stringify(data)}\n`, { level: 9 }));
  } else {
    writeFileSync(path, `${JSON.stringify(data)}\n`);
    toFormat.push(path);
  }
  written.push(path);
}

rmSync(join(options.out, 'sec'), { recursive: true, force: true });
// En `finnhub` solo se borran las capturas: las noticias (`news_*`, `company-news_*`) y el
// calendario del mercado (`calendar_market`) son INVENTADOS a mano (el repositorio es público) y no
// salen de ninguna captura.
const finnhubOut = join(options.out, 'finnhub');
if (existsSync(finnhubOut)) {
  for (const file of readdirSync(finnhubOut)) {
    if (!INVENTED_FINNHUB_FIXTURES.test(file)) rmSync(join(finnhubOut, file), { force: true });
  }
}

const secDir = join(input, 'sec');
for (const file of readdirSync(secDir).sort()) {
  const path = join(secDir, file);
  if (file === 'company_tickers.json') {
    write('sec/company_tickers.json', trimTickers(read(path)));
  } else if (file.startsWith('facts_') && file.endsWith('.json')) {
    const raw = read(path);
    const cutoffMs = latestPeriodEnd(raw.facts ?? {}) - options.years * 365 * DAY - 30 * DAY;
    write(`sec/${file}`, trimFacts(raw, cutoffMs), { compress: true });
  } else if (file.startsWith('submissions_') && file.endsWith('.json')) {
    write(`sec/${file}`, trimSubmissions(read(path)));
  }
}

/**
 * De la serie histórica de `/stock/metric` (miles de datos por empresa) quedan los últimos
 * trimestres y años de las series que usa el test de validación.
 */
const KEPT_SERIES = [
  'bookValue',
  'currentRatio',
  'ebitda',
  'eps',
  'fcfMargin',
  'grossMargin',
  'netMargin',
  'operatingMargin',
  'sgaToSale',
];
function trimMetricSeries(series = {}) {
  const trim = (group, count) =>
    Object.fromEntries(
      KEPT_SERIES.filter((key) => group?.[key]).map((key) => [key, group[key].slice(0, count)]),
    );
  return { annual: trim(series.annual, 3), quarterly: trim(series.quarterly, 8) };
}

const finnhubDir = join(input, 'finnhub');
if (existsSync(finnhubDir)) {
  for (const file of readdirSync(finnhubDir).sort()) {
    if (!file.endsWith('.json') || INVENTED_FINNHUB_FIXTURES.test(file)) continue;
    const raw = read(join(finnhubDir, file));
    if (file.startsWith('metric_')) raw.series = trimMetricSeries(raw.series);
    write(`finnhub/${file}`, raw);
  }
}

// Prettier deja los JSON como espera `pnpm format:check` (el formato es parte del repositorio).
execFileSync('pnpm', ['exec', 'prettier', '--write', ...toFormat], {
  cwd: packageDir,
  stdio: 'ignore',
});

let total = 0;
for (const path of written) {
  const size = statSync(path).size;
  total += size;
  console.log(`${(size / 1024).toFixed(0).padStart(6)} KB  ${path.slice(options.out.length + 1)}`);
}
console.log(`${(total / 1024 / 1024).toFixed(2)} MB en total (${written.length} ficheros)`);
