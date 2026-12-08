import { describe, expect, it } from 'vitest';

import { parseSubmissions, type SecSubmissions } from '../src';
import { fixture } from './helpers';

describe('parseSubmissions', () => {
  it('AAPL: razón social, SIC, cierre fiscal y estado', () => {
    const info = parseSubmissions(fixture<SecSubmissions>('sec', 'submissions_AAPL'));
    expect(info?.profile).toEqual({
      cik: '0000320193',
      legalName: 'Apple Inc.',
      sicCode: '3571',
      sicDescription: 'Electronic Computers',
      fiscalYearEnd: '0925',
      stateOfIncorporation: 'CA',
    });
  });

  it('no inventa una web que la SEC deja vacía', () => {
    const info = parseSubmissions(fixture<SecSubmissions>('sec', 'submissions_AAPL'));
    expect(info?.profile).not.toHaveProperty('website');
  });

  it('informa la web si la ficha la trae (y la de inversores si no hay otra)', () => {
    const base = { cik: '1', name: 'X Corp', sic: '1000' };
    expect(parseSubmissions({ ...base, website: 'https://x.example' })?.profile.website).toBe(
      'https://x.example',
    );
    expect(
      parseSubmissions({ ...base, website: '', investorWebsite: 'https://ir.x.example' })?.profile
        .website,
    ).toBe('https://ir.x.example');
  });

  it('JPM: banco, con cierre en diciembre', () => {
    const info = parseSubmissions(fixture<SecSubmissions>('sec', 'submissions_JPM'));
    expect(info?.profile).toMatchObject({
      cik: '0000019617',
      legalName: 'JPMORGAN CHASE & CO',
      sicCode: '6021',
      sicDescription: 'National Commercial Banks',
      fiscalYearEnd: '1231',
      stateOfIncorporation: 'DE',
    });
  });

  it('TSM: sin estado de incorporación y sin informes 10-K ni 10-Q', () => {
    const info = parseSubmissions(fixture<SecSubmissions>('sec', 'submissions_TSM'));
    expect(info?.profile.cik).toBe('0001046179');
    expect(info?.profile).not.toHaveProperty('stateOfIncorporation');
    expect(info?.latestFiling).toBeUndefined();
  });

  it('detecta el último informe periódico para saber si hay uno nuevo', () => {
    const aapl = parseSubmissions(fixture<SecSubmissions>('sec', 'submissions_AAPL'));
    expect(aapl?.latestFiling).toEqual({
      form: '10-K',
      filingDate: '2026-11-03',
      acceptedAt: '2026-11-03T13:05:15.000Z',
      reportDate: '2026-09-26',
      accession: '0000320193-26-000026',
    });
    const jpm = parseSubmissions(fixture<SecSubmissions>('sec', 'submissions_JPM'));
    expect(jpm?.latestFiling?.form).toBe('10-Q');
    expect(jpm?.latestFiling?.reportDate).toBe('2026-09-30');
  });

  it('ignora los demás formularios aunque sean más recientes', () => {
    const info = parseSubmissions({
      cik: 5,
      name: 'Y Inc',
      filings: {
        recent: {
          form: ['4', '8-K', '10-Q', '10-K'],
          filingDate: ['2026-12-05', '2026-12-01', '2026-11-03', '2026-02-20'],
          accessionNumber: ['a', 'b', 'c', 'd'],
        },
      },
    });
    expect(info?.latestFiling).toMatchObject({
      form: '10-Q',
      filingDate: '2026-11-03',
      accession: 'c',
    });
  });

  it('sin CIK o sin nombre no hay perfil', () => {
    expect(parseSubmissions(null)).toBeUndefined();
    expect(parseSubmissions(undefined)).toBeUndefined();
    expect(parseSubmissions({ name: 'Sin CIK' })).toBeUndefined();
    expect(parseSubmissions({ cik: '1' })).toBeUndefined();
  });

  it('descarta un cierre fiscal que no tiene el formato MMDD', () => {
    const info = parseSubmissions({ cik: 1, name: 'Z', fiscalYearEnd: 'dic' });
    expect(info?.profile).not.toHaveProperty('fiscalYearEnd');
  });
});
