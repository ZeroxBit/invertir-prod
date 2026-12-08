// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { makeProfile } from './test-fixtures';
import { ProfileCard } from './profile-card';

afterEach(cleanup);

const NBSP = ' ';
/** Valor (dd) de una fila por su etiqueta (dt). */
const rowValue = (label: string) =>
  screen.getByText(label, { selector: 'dt' }).nextElementSibling as HTMLElement;

describe('ProfileCard', () => {
  it('muestra los datos de la empresa', () => {
    render(<ProfileCard profile={makeProfile()} />);

    expect(rowValue('Nombre legal').textContent).toBe('ADVANCED MICRO DEVICES INC');
    expect(rowValue('Actividad (SIC)').textContent).toBe(
      'Semiconductors & Related Devices (SIC 3674)',
    );
    expect(rowValue('Industria').textContent).toBe('Semiconductors');
    expect(rowValue('Estado de incorporación').textContent).toBe('DE');
    expect(rowValue('Beta').textContent).toBe('2.61');
  });

  it('el cierre fiscal va en texto: 26 de septiembre', () => {
    render(<ProfileCard profile={makeProfile({ fiscalYearEnd: '0926' })} />);

    expect(rowValue('Cierre del año fiscal').textContent).toBe('26 de septiembre');
  });

  it('la salida a bolsa es una fecha en UTC (no se corre un día)', () => {
    render(<ProfileCard profile={makeProfile({ ipoDate: '1979-10-15' })} />);

    expect(rowValue('Salida a bolsa').textContent).toBe('15 oct 1979');
    expect(rowValue('Salida a bolsa').querySelector('time')?.getAttribute('datetime')).toBe(
      '1979-10-15',
    );
  });

  it('capitalización y acciones en circulación en formato compacto', () => {
    render(<ProfileCard profile={makeProfile()} />);

    expect(rowValue('Capitalización de mercado').textContent).toBe(`739.9${NBSP}mil${NBSP}M USD`);
    expect(rowValue('Acciones en circulación').textContent).toBe(`1.6${NBSP}mil${NBSP}M`);
  });

  it('una entidad financiera lleva su insignia', () => {
    render(<ProfileCard profile={makeProfile({ isFinancial: true })} />);

    expect(screen.getByText('Entidad financiera')).toBeTruthy();
  });

  it('el sitio web es un enlace externo seguro (rel="noopener noreferrer")', () => {
    render(<ProfileCard profile={makeProfile({ website: 'https://www.amd.com/' })} />);

    const link = within(rowValue('Sitio web')).getByRole('link', { name: 'amd.com' });
    expect(link.getAttribute('href')).toBe('https://www.amd.com/');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link.getAttribute('target')).toBe('_blank');
  });

  it.each([
    'javascript:alert(document.cookie)',
    'data:text/html,<h1>x</h1>',
    'amd.com',
    'no es una web',
    '',
  ])('una web inválida (%j) no se enlaza ni se muestra', (website) => {
    render(<ProfileCard profile={makeProfile({ website })} />);

    expect(screen.queryByText('Sitio web', { selector: 'dt' })).toBeNull();
    for (const link of screen.getAllByRole('link')) {
      expect(link.getAttribute('href')).not.toMatch(/^(javascript|data):/i);
    }
  });

  it('enlaza a los informes de la empresa en la SEC con rel seguro', () => {
    render(<ProfileCard profile={makeProfile()} />);

    const link = within(rowValue('Informes en la SEC')).getByRole('link');
    expect(link.getAttribute('href')).toBe(
      'https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=0000002488&type=10-&dateb=&owner=include&count=40',
    );
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.textContent).toContain('ADVANCED MICRO DEVICES INC');
    expect(rowValue('Informes en la SEC').textContent).toContain('CIK 0000002488');
  });

  it('solo salen los datos que la fuente trae', () => {
    render(
      <ProfileCard
        profile={{ cik: '0000021344', legalName: 'COCA COLA CO', isFinancial: false }}
      />,
    );

    const labels = screen.getAllByText(/./, { selector: 'dt' }).map((term) => term.textContent);
    expect(labels).toEqual(['Nombre legal', 'Informes en la SEC']);
  });

  it('un cierre fiscal con formato inválido se omite', () => {
    render(<ProfileCard profile={makeProfile({ fiscalYearEnd: '99' })} />);

    expect(screen.queryByText('Cierre del año fiscal')).toBeNull();
  });
});
