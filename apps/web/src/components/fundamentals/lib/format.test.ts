import { describe, expect, it } from 'vitest';
import {
  epsSurprisePercent,
  fiscalYearEndText,
  formatCompactAmount,
  formatFraction,
  formatMillionsAxis,
  formatMillionsDetail,
  formatMultiple,
  formatStatementValue,
  monthLabel,
  periodLabel,
  periodShortLabel,
  safeWebUrl,
  secFilingsUrl,
} from './format';

const NBSP = ' ';

describe('formatStatementValue', () => {
  it('escribe los importes en millones, sin decimales por defecto: 383,285', () => {
    expect(formatStatementValue(383_285_000_000, 'currency')).toBe('383,285');
    expect(formatStatementValue(34_639_000_000, 'currency')).toBe('34,639');
    expect(formatStatementValue(100_000_000, 'currency')).toBe('100');
  });

  it('los decimales no dependen de lo grande que sea cada valor: los fija la tabla', () => {
    // Antes una partida de menos de 100 millones llevaba un decimal y las demás no.
    expect(formatStatementValue(85_600_000, 'currency')).toBe('86');
    expect(formatStatementValue(1_000_000, 'currency')).toBe('1');
    expect(formatStatementValue(85_600_000, 'currency', 0)).toBe('86');
    expect(formatStatementValue(85_600_000, 'currency', 1)).toBe('85.6');
    expect(formatStatementValue(1_000_000, 'currency', 1)).toBe('1.0');
    expect(formatStatementValue(34_639_000_000, 'currency', 1)).toBe('34,639.0');
  });

  it('los negativos conservan el signo', () => {
    expect(formatStatementValue(-5_533_000_000, 'currency')).toBe('-5,533');
    expect(formatStatementValue(-103_000_000, 'currency')).toBe('-103');
  });

  it('las acciones también van en millones', () => {
    expect(formatStatementValue(1_636_000_000, 'shares')).toBe('1,636');
  });

  it('los importes por acción llevan 2 decimales y no se dividen entre un millón', () => {
    expect(formatStatementValue(2.65, 'perShare')).toBe('2.65');
    expect(formatStatementValue(-0.19, 'perShare')).toBe('-0.19');
    expect(formatStatementValue(3, 'perShare')).toBe('3.00');
  });

  it('sin dato muestra una raya, nunca un cero', () => {
    expect(formatStatementValue(null, 'currency')).toBe('—');
    expect(formatStatementValue(undefined, 'perShare')).toBe('—');
    expect(formatStatementValue(Number.NaN, 'shares')).toBe('—');
    expect(formatStatementValue(0, 'currency')).toBe('0');
    expect(formatStatementValue(0, 'currency', 1)).toBe('0.0');
  });
});

describe('formatMillionsAxis', () => {
  it('escribe los importes del eje en millones, sin unidad', () => {
    expect(formatMillionsAxis(34_639_000_000)).toBe('34,639');
    expect(formatMillionsAxis(0)).toBe('0');
    expect(formatMillionsAxis(-10_000_000_000)).toBe('-10,000');
    expect(formatMillionsAxis(2_500_000)).toBe('2.5');
  });
});

describe('formatCompactAmount y formatMillionsDetail', () => {
  it('abrevia con mil M (miles de millones) y M', () => {
    expect(formatCompactAmount(34_639_000_000)).toBe(`34.6${NBSP}mil${NBSP}M`);
    expect(formatCompactAmount(812_000_000)).toBe(`812${NBSP}M`);
    expect(formatCompactAmount(null)).toBe('—');
  });

  it('el detalle del tooltip va en millones con su unidad', () => {
    expect(formatMillionsDetail(34_639_000_000)).toBe(`34,639${NBSP}M`);
    expect(formatMillionsDetail(-3_000_000_000)).toBe(`-3,000${NBSP}M`);
  });

  it('el detalle usa los mismos decimales que su tabla', () => {
    expect(formatMillionsDetail(85_600_000)).toBe(`86${NBSP}M`);
    expect(formatMillionsDetail(85_600_000, 1)).toBe(`85.6${NBSP}M`);
    expect(formatMillionsDetail(92_000_000, 1)).toBe(`92.0${NBSP}M`);
  });
});

describe('formatMultiple y formatFraction', () => {
  it('los múltiplos van con ×', () => {
    expect(formatMultiple(46.694)).toBe('46.7×');
    expect(formatMultiple(null)).toBe('—');
  });

  it('las fracciones se escriben como porcentaje: 0.2865 es 28.7%', () => {
    expect(formatFraction(0.2865)).toBe('28.7%');
    expect(formatFraction(0.0219, { decimals: 2 })).toBe('2.19%');
    expect(formatFraction(0.42, { decimals: 0 })).toBe('42%');
    expect(formatFraction(0)).toBe('0.0%');
    expect(formatFraction(null)).toBe('—');
  });

  it('con signo para los crecimientos', () => {
    expect(formatFraction(0.0711, { signed: true })).toBe('+7.1%');
    expect(formatFraction(-0.05, { signed: true })).toBe('-5.0%');
  });
});

describe('fiscalYearEndText', () => {
  it('escribe el cierre fiscal en texto', () => {
    expect(fiscalYearEndText('0926')).toBe('26 de septiembre');
    expect(fiscalYearEndText('1231')).toBe('31 de diciembre');
    expect(fiscalYearEndText('0101')).toBe('1 de enero');
    expect(fiscalYearEndText('0630')).toBe('30 de junio');
  });

  it('con un formato inválido no inventa nada', () => {
    for (const value of ['', '926', '1326', '0032', 'abcd', null, undefined, '12-31']) {
      expect(fiscalYearEndText(value as string)).toBeNull();
    }
  });
});

describe('periodLabel y periodShortLabel', () => {
  it('nombra los periodos: FY 2025 y T3 2026', () => {
    expect(periodLabel(2025, 'FY')).toBe('FY 2025');
    expect(periodLabel(2026, 'Q3')).toBe('T3 2026');
  });

  it('en el eje: 2025 (anual) o T3 26 (trimestre)', () => {
    expect(periodShortLabel(2025, 'FY', 'annual')).toBe('2025');
    expect(periodShortLabel(2026, 'Q3', 'quarter')).toBe('T3 26');
  });
});

describe('safeWebUrl', () => {
  it('acepta http y https', () => {
    expect(safeWebUrl('https://www.amd.com/')?.hostname).toBe('www.amd.com');
    expect(safeWebUrl('http://example.com')?.href).toBe('http://example.com/');
    expect(safeWebUrl('  https://example.com/x  ')?.pathname).toBe('/x');
  });

  it.each([
    'javascript:alert(1)',
    'JAVASCRIPT:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'file:///etc/passwd',
    'ftp://example.com',
    'vbscript:msgbox(1)',
    'www.amd.com',
    'amd.com',
    '//evil.example',
    '',
    '   ',
    'no es una url',
  ])('rechaza %j', (value) => {
    expect(safeWebUrl(value)).toBeNull();
  });

  it('rechaza lo que no es texto', () => {
    expect(safeWebUrl(undefined)).toBeNull();
    expect(safeWebUrl(null)).toBeNull();
  });
});

describe('secFilingsUrl', () => {
  it('enlaza a los informes 10-K y 10-Q de la empresa en EDGAR', () => {
    expect(secFilingsUrl('0000002488')).toBe(
      'https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=0000002488&type=10-&dateb=&owner=include&count=40',
    );
  });

  it('solo deja los dígitos del CIK (no se cuela nada en la URL)', () => {
    expect(secFilingsUrl('0000002488&evil=1')).toContain('CIK=00000024881&');
    expect(secFilingsUrl('abc')).toContain('CIK=&');
  });
});

describe('epsSurprisePercent', () => {
  it('(real − estimado) / |estimado|', () => {
    expect(epsSurprisePercent(2.09, 1.9704)).toBeCloseTo(6.07, 1);
    expect(epsSurprisePercent(1.0, 1.25)).toBeCloseTo(-20, 5);
  });

  it('con un estimado negativo la sorpresa positiva sigue siendo positiva', () => {
    expect(epsSurprisePercent(-0.1, -0.2)).toBeCloseTo(50, 5);
  });

  it('sin real, sin estimado o con estimado cero no hay sorpresa', () => {
    expect(epsSurprisePercent(null, 1)).toBeNull();
    expect(epsSurprisePercent(1, null)).toBeNull();
    expect(epsSurprisePercent(1, 0)).toBeNull();
    expect(epsSurprisePercent(Number.NaN, 1)).toBeNull();
  });
});

describe('monthLabel', () => {
  it('escribe el mes y el año', () => {
    expect(monthLabel('2026-12-01')).toBe('dic 2026');
  });

  it('una fecha inválida da una raya', () => {
    expect(monthLabel('nunca')).toBe('—');
  });
});
