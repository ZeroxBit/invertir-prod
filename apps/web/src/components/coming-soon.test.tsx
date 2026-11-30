// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ComingSoon } from './coming-soon';

afterEach(cleanup);

describe('ComingSoon', () => {
  it('muestra el título como encabezado principal y la etiqueta "Próximamente"', () => {
    render(<ComingSoon title="Screener" />);

    expect(screen.getByRole('heading', { level: 1, name: 'Screener' })).toBeTruthy();
    expect(screen.getByText('Próximamente')).toBeTruthy();
  });

  it('usa la descripción recibida', () => {
    render(<ComingSoon title="Noticias" description="Titulares con su fuente." />);

    expect(screen.getByText('Titulares con su fuente.')).toBeTruthy();
  });
});
