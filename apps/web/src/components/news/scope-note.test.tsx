// @vitest-environment jsdom
import type { InstrumentNewsScope } from '@invertir/shared';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ScopeNote, describeCategories } from './scope-note';

afterEach(cleanup);

function renderNote(symbol: string, scope: InstrumentNewsScope) {
  return render(<ScopeNote symbol={symbol} scope={scope} />);
}

describe('ScopeNote', () => {
  it('company: nota breve de que algunas noticias solo mencionan el valor', () => {
    renderNote('AAPL', { kind: 'company', symbol: 'AAPL' });

    expect(
      screen.getByText('Algunas noticias solo mencionan a AAPL, sin ser su tema principal.'),
    ).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('similar con el mismo índice: dice que no hay noticias gratuitas y enlaza a la ficha del ETF', () => {
    const { container } = renderNote('CSPX.L', { kind: 'similar', symbol: 'SPY', sameIndex: true });

    expect(container.textContent).toBe(
      'No hay noticias gratuitas de CSPX.L. Estas son las de SPY, un ETF de EE.UU. que sigue el mismo índice.',
    );
    expect(screen.getByRole('link', { name: 'SPY' }).getAttribute('href')).toBe('/instrumento/SPY');
    expect(screen.getByRole('note')).toBeTruthy();
  });

  it('similar con un índice parecido', () => {
    const { container } = renderNote('VWRA.L', { kind: 'similar', symbol: 'VT', sameIndex: false });

    expect(container.textContent).toBe(
      'No hay noticias gratuitas de VWRA.L. Estas son las de VT, un ETF de EE.UU. que sigue un índice parecido.',
    );
    expect(screen.getByRole('link', { name: 'VT' }).getAttribute('href')).toBe('/instrumento/VT');
  });

  it('categories de cripto: noticias de criptomonedas en general, no solo del par', () => {
    const { container } = renderNote('BTC/USD', { kind: 'categories', categories: ['crypto'] });

    expect(container.textContent).toBe(
      'Estas son noticias de criptomonedas en general, no solo de BTC/USD.',
    );
  });

  it('categories de divisas y generales: de divisas y de actualidad general', () => {
    const { container } = renderNote('EUR/USD', {
      kind: 'categories',
      categories: ['forex', 'general'],
    });

    expect(container.textContent).toBe(
      'Estas son noticias de divisas y de actualidad general, no solo de EUR/USD.',
    );
  });

  it('categories generales: de actualidad general', () => {
    const { container } = renderNote('SAP.DE', { kind: 'categories', categories: ['general'] });

    expect(container.textContent).toBe(
      'Estas son noticias de actualidad general, no solo de SAP.DE.',
    );
  });
});

describe('describeCategories', () => {
  it('el orden de forex y general da igual', () => {
    expect(describeCategories(['general', 'forex'])).toBe('divisas y de actualidad general');
  });

  it('otras combinaciones se enumeran con "y"', () => {
    expect(describeCategories(['merger'])).toBe('fusiones y adquisiciones');
    expect(describeCategories(['crypto', 'merger'])).toBe(
      'criptomonedas en general y fusiones y adquisiciones',
    );
    expect(describeCategories(['general', 'merger'])).toBe(
      'actualidad general y fusiones y adquisiciones',
    );
  });
});
