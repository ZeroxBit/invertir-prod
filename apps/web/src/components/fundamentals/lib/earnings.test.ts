import { describe, expect, it } from 'vitest';
import { makeEarnings, makeQuarterRows, makeRecommendations, makeRow } from '../test-fixtures';
import {
  buildEarningsRows,
  earningsAxisLabel,
  officialEps,
  recommendationPoints,
} from './earnings';

describe('officialEps (cruce con la SEC)', () => {
  const quarters = makeQuarterRows();

  it('busca el BPA diluido del trimestre por año y periodo fiscales', () => {
    expect(officialEps({ fiscalYear: 2026, fiscalQuarter: 3 }, quarters)).toBe(0.8);
    expect(officialEps({ fiscalYear: 2026, fiscalQuarter: 1 }, quarters)).toBe(0.55);
    expect(officialEps({ fiscalYear: 2025, fiscalQuarter: 4 }, quarters)).toBe(0.5);
  });

  it('no mezcla trimestres de otro año', () => {
    expect(officialEps({ fiscalYear: 2025, fiscalQuarter: 3 }, quarters)).toBeNull();
  });

  it('si el año fiscal se numera distinto, cruza por la fecha de cierre del periodo', () => {
    expect(
      officialEps({ fiscalYear: 2027, fiscalQuarter: 3, periodEnd: '2026-09-26' }, quarters),
    ).toBe(0.8);
  });

  it('el año y periodo fiscal mandan sobre la fecha', () => {
    const rows = [
      makeRow(2026, 'Q3', { periodEnd: '2026-09-26', income: { epsDiluted: 0.8 } }),
      makeRow(2026, 'Q2', { periodEnd: '2026-06-27', income: { epsDiluted: 0.6 } }),
    ];

    expect(officialEps({ fiscalYear: 2026, fiscalQuarter: 2, periodEnd: '2026-09-26' }, rows)).toBe(
      0.6,
    );
  });

  it('un trimestre sin BPA oficial (o sin trimestres de la SEC) da null, no un cero', () => {
    expect(
      officialEps({ fiscalYear: 2026, fiscalQuarter: 3 }, [
        makeRow(2026, 'Q3', { income: { epsDiluted: null } }),
      ]),
    ).toBeNull();
    expect(officialEps({ fiscalYear: 2026, fiscalQuarter: 3 }, [])).toBeNull();
  });
});

describe('buildEarningsRows', () => {
  const rows = buildEarningsRows(makeEarnings().history, makeQuarterRows());

  it('una fila por trimestre, del más reciente al más antiguo, con su etiqueta', () => {
    expect(rows.map((row) => row.label)).toEqual(['T3 2026', 'T2 2026', 'T1 2026', 'T4 2025']);
    expect(rows[0]).toMatchObject({
      epsEstimate: 1.9704,
      epsActual: 2.09,
      periodEnd: '2026-09-26',
      reportDate: '2026-09-30',
    });
  });

  it('calcula la sorpresa % de cada trimestre', () => {
    expect(rows[0]?.surprise).toBeCloseTo(6.07, 1);
    expect(rows[3]?.surprise).toBeCloseTo(-7.69, 1);
  });

  it('sin estimación no hay sorpresa', () => {
    expect(rows[2]).toMatchObject({ epsEstimate: null, surprise: null });
  });

  it('añade el BPA oficial (SEC) cruzando año y trimestre fiscales', () => {
    expect(rows.map((row) => row.epsOfficial)).toEqual([0.8, 0.67, 0.55, 0.5]);
  });

  it('el BPA de los analistas (ajustado) y el oficial son distintos y no se mezclan', () => {
    expect(rows[0]?.epsActual).toBe(2.09);
    expect(rows[0]?.epsOfficial).toBe(0.8);
  });

  it('sin trimestres de la SEC la columna oficial queda vacía', () => {
    const noSec = buildEarningsRows(makeEarnings().history, []);

    expect(noSec.every((row) => row.epsOfficial === null)).toBe(true);
  });

  it('sin historial no hay filas', () => {
    expect(buildEarningsRows([], makeQuarterRows())).toEqual([]);
  });
});

describe('earningsAxisLabel', () => {
  it('abrevia el año en el eje', () => {
    expect(earningsAxisLabel({ label: 'T3 2026' })).toBe('T3 26');
  });
});

describe('recommendationPoints', () => {
  it('ordena de antiguo a reciente y suma el total de analistas de cada mes', () => {
    const points = recommendationPoints(makeRecommendations().trends);

    expect(points.map((point) => point.label)).toEqual(['oct 2026', 'nov 2026', 'dic 2026']);
    expect(points.map((point) => point.total)).toEqual([60, 60, 59]);
  });
});
