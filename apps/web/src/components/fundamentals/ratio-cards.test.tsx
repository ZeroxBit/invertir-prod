// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { makeProfile, makeRatios } from './test-fixtures';
import { PriceUsed, RatioCards } from './ratio-cards';

afterEach(cleanup);

const card = (key: string) => document.querySelector(`[data-ratio="${key}"]`) as HTMLElement;
const value = (key: string) => card(key).querySelector('dd[data-tone]')?.textContent;

function renderCards(
  ratios = makeRatios(),
  profile: ReturnType<typeof makeProfile> | null = makeProfile(),
  noDividends?: boolean,
) {
  return render(
    <RatioCards ratios={ratios} profile={profile} currency="USD" noDividends={noDividends} />,
  );
}

describe('RatioCards: grupos y explicaciones', () => {
  it('muestra los cinco grupos como encabezados', () => {
    renderCards();

    expect(
      screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent),
    ).toEqual(['Valoración', 'Rentabilidad', 'Solidez', 'Dividendo', 'Crecimiento']);
  });

  it('cada ratio es una tarjeta con su nombre, su valor y una explicación breve', () => {
    renderCards();

    const pe = card('pe');
    expect(within(pe).getByText('P/E (precio / utilidad)')).toBeTruthy();
    expect(value('pe')).toBe('46.7×');
    expect(pe.textContent).toContain('Cuántos dólares se pagan por cada dólar de utilidad');
    expect(card('grossMargin').textContent).toContain('De cada dólar vendido');
  });

  it('las tarjetas son una lista de definiciones (término y valor asociados)', () => {
    renderCards();

    const group = screen
      .getByRole('heading', { name: 'Valoración' })
      .closest('section') as HTMLElement;
    expect(group.querySelector('dl')).not.toBeNull();
    expect(card('pe').querySelector('dt')?.textContent).toBe('P/E (precio / utilidad)');
  });

  it('las fracciones salen como porcentaje (no como 0.1677)', () => {
    renderCards();

    expect(value('netMargin')).toBe('16.8%');
    expect(value('roe')).toBe('11.6%');
    expect(value('revenueGrowthYoY')).toBe('+41.9%');
    expect(value('epsGrowthYoY')).toBe('+127.1%');
  });

  it('un ratio nulo sin más información (puede faltar el dato) sale con "—"', () => {
    renderCards();

    expect(value('dividendYield')).toBe('—');
    expect(card('dividendYield').querySelector('dd[data-tone]')?.getAttribute('data-tone')).toBe(
      'missing',
    );
  });
});

describe('RatioCards: empresa que no paga dividendos', () => {
  it('con noDividends, los ratios de dividendo dicen "Sin dividendos en los últimos 12 meses"', () => {
    renderCards(makeRatios(), makeProfile(), true);

    for (const key of ['dividendYield', 'payoutRatio']) {
      expect(value(key)).toBe('Sin dividendos en los últimos 12 meses');
      expect(card(key).querySelector('dd[data-tone]')?.getAttribute('data-tone')).toBe('na');
    }
  });

  it('solo cambia los de dividendo: lo demás sigue igual', () => {
    renderCards(makeRatios({ revenueGrowthYoY: null }), makeProfile(), true);

    expect(value('revenueGrowthYoY')).toBe('—');
    expect(value('pe')).toBe('46.7×');
  });

  it('un ratio de dividendo con valor se muestra aunque noDividends sea verdadero', () => {
    renderCards(makeRatios({ dividendYield: 0.012 }), makeProfile(), true);

    expect(value('dividendYield')).toBe('1.2%');
  });

  it('sin noDividends (o falso) siguen en "—"', () => {
    renderCards(makeRatios(), makeProfile(), false);

    expect(value('dividendYield')).toBe('—');
    expect(value('payoutRatio')).toBe('—');
  });
});

describe('RatioCards: P/E con pérdidas', () => {
  it('un P/E nulo por pérdidas dice "No aplica (pérdidas)", no "—"', () => {
    renderCards(makeRatios({ pe: null, netMargin: -0.2, roe: -0.3 }));

    expect(value('pe')).toBe('No aplica (pérdidas)');
    expect(card('pe').textContent).toContain('pérdidas en los últimos 12 meses');
  });
});

describe('RatioCards: entidades financieras', () => {
  const jpm = makeRatios({
    debtToEquity: null,
    evEbitda: null,
    grossMargin: null,
    operatingMargin: null,
    currentRatio: null,
    freeCashFlowYield: null,
  });

  it('explica por qué faltan deuda/capital y EV/EBITDA', () => {
    renderCards(jpm, makeProfile({ isFinancial: true, legalName: 'JPMORGAN CHASE & CO' }));

    expect(screen.getByRole('note').textContent).toContain('entidad financiera');
    expect(screen.getByRole('note').textContent).toContain('EV/EBITDA');
    for (const key of ['debtToEquity', 'evEbitda']) {
      expect(value(key)).toBe('No aplica');
      expect(card(key).textContent).toContain('entidad financiera');
    }
  });

  it('en una empresa normal no sale la nota de entidad financiera', () => {
    renderCards();

    expect(screen.queryByRole('note')).toBeNull();
  });

  it('sin perfil (aún no cargado) tampoco', () => {
    renderCards(makeRatios(), null);

    expect(screen.queryByRole('note')).toBeNull();
  });
});

describe('PriceUsed: precio y su origen', () => {
  it('con cotización: dice el precio y la fecha de la cotización', () => {
    const { container } = render(<PriceUsed ratios={makeRatios()} currency="USD" />);

    const text = container.textContent ?? '';
    expect(text).toContain('Ratios calculados con el precio de');
    expect(text).toContain('USD 214.67');
    expect(text).toContain('(cotización del');
    expect(container.querySelector('time')?.getAttribute('datetime')).toBe(
      '2026-12-03T14:45:25.000Z',
    );
    expect(text).not.toContain('Finnhub');
  });

  it('con priceSource = profile: dice "precio real según Finnhub"', () => {
    const { container } = render(
      <PriceUsed
        ratios={makeRatios({ priceSource: 'profile', price: 95.72, asOf: null })}
        currency="USD"
      />,
    );

    const text = container.textContent ?? '';
    expect(text).toContain('(precio real según Finnhub).');
    expect(text).not.toContain('implícito');
    expect(text).not.toContain('capitalización');
    expect(text).toContain('USD 95.72');
    expect(text).not.toContain('cotización del');
  });

  it('con priceSource = profile y fecha, también la dice', () => {
    const { container } = render(
      <PriceUsed
        ratios={makeRatios({
          priceSource: 'profile',
          price: 317.54,
          asOf: '2026-12-07T21:22:41.421Z',
        })}
        currency="USD"
      />,
    );

    expect(container.textContent).toContain('precio real según Finnhub, del ');
    expect(container.textContent).not.toContain('implícito');
    expect(container.querySelector('time')?.getAttribute('datetime')).toBe(
      '2026-12-07T21:22:41.421Z',
    );
  });

  it('sin precio: explica qué ratios no se pueden calcular', () => {
    const { container } = render(
      <PriceUsed
        ratios={makeRatios({ price: null, priceSource: null, asOf: null })}
        currency="USD"
      />,
    );

    expect(container.textContent).toContain('Todavía no hay precio');
    expect(container.textContent).toContain('P/E, P/S, P/B, EV/EBITDA');
  });

  it('se muestra en las tarjetas, encima de los grupos', () => {
    renderCards(makeRatios({ priceSource: 'profile', price: 95.72, asOf: null }));

    expect(screen.getByText(/precio real según Finnhub/)).toBeTruthy();
  });
});
