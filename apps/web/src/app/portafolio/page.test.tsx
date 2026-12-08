import { isValidElement } from 'react';
import { describe, expect, it } from 'vitest';
import { PortfolioView } from '@/components/portfolio/portfolio-view';
import PortafolioPage, { metadata } from './page';

/** La página es un componente de servidor `async`: se llama como función y se mira qué devuelve. */
async function render(searchParams: Record<string, string | string[] | undefined>) {
  const element = await PortafolioPage({ searchParams: Promise.resolve(searchParams) });
  expect(isValidElement(element)).toBe(true);
  expect(element.type).toBe(PortfolioView);
  return element.props as { initialCurrency: string | null };
}

describe('página /portafolio', () => {
  it('tiene título', () => {
    expect(metadata.title).toBe('Portafolio');
  });

  it('pasa la divisa de la URL a la vista', async () => {
    expect(await render({ moneda: 'MXN' })).toEqual({ initialCurrency: 'MXN' });
    expect(await render({ moneda: 'usd' })).toEqual({ initialCurrency: 'USD' });
  });

  it('sin divisa en la URL, o con una que no vale, deja que la vista use la recordada', async () => {
    expect(await render({})).toEqual({ initialCurrency: null });
    expect(await render({ moneda: 'EUR' })).toEqual({ initialCurrency: null });
    expect(await render({ moneda: '' })).toEqual({ initialCurrency: null });
  });

  it('con el parámetro repetido usa el primero', async () => {
    expect(await render({ moneda: ['MXN', 'USD'] })).toEqual({ initialCurrency: 'MXN' });
  });
});
