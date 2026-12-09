// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CalendarControls, type CalendarControlsProps } from './calendar-controls';

afterEach(cleanup);

function renderControls(props: Partial<CalendarControlsProps> = {}) {
  return render(
    <CalendarControls
      week="2026-12-07"
      weekParam="2026-12-07"
      isCurrentWeek={false}
      mineOnly={false}
      includeAll={false}
      withoutFigures={0}
      {...props}
    />,
  );
}

const weekNav = () => within(screen.getByRole('navigation', { name: 'Semana' }));
const filterNav = () => within(screen.getByRole('navigation', { name: 'Qué empresas ver' }));
const hrefs = (nav: ReturnType<typeof weekNav>) =>
  nav.getAllByRole('link').map((link) => [link.textContent, link.getAttribute('href')]);

describe('CalendarControls: semana', () => {
  it('titula la semana con su rango de fechas', () => {
    renderControls();

    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(
      'Del 7 al 13 de diciembre de 2026',
    );
  });

  it('enlaza a la semana anterior, a esta semana (sin ?semana=) y a la siguiente', () => {
    renderControls();

    expect(hrefs(weekNav())).toEqual([
      ['Semana anterior', '/calendario?semana=2026-11-30'],
      ['Esta semana', '/calendario'],
      ['Semana siguiente', '/calendario?semana=2026-12-14'],
    ]);
  });

  it('cruza el cambio de año hacia delante y hacia atrás', () => {
    renderControls({ week: '2026-12-28', weekParam: '2026-12-28' });

    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(
      'Del 28 de diciembre de 2026 al 3 de enero de 2027',
    );
    expect(hrefs(weekNav()).map(([, href]) => href)).toEqual([
      '/calendario?semana=2026-12-21',
      '/calendario',
      '/calendario?semana=2027-01-04',
    ]);

    cleanup();
    renderControls({ week: '2027-01-04', weekParam: '2027-01-04' });
    expect(hrefs(weekNav())[0]?.[1]).toBe('/calendario?semana=2026-12-28');
  });

  it('la semana conserva los filtros', () => {
    renderControls({ mineOnly: true, includeAll: true, withoutFigures: 3 });

    expect(hrefs(weekNav()).map(([, href]) => href)).toEqual([
      '/calendario?semana=2026-11-30&ver=mios&todas=1',
      '/calendario?ver=mios&todas=1',
      '/calendario?semana=2026-12-14&ver=mios&todas=1',
    ]);
  });

  it('"Esta semana" va marcada solo cuando se está en ella', () => {
    renderControls({ isCurrentWeek: true });

    expect(
      weekNav()
        .getAllByRole('link')
        .filter((link) => link.getAttribute('aria-current') === 'true')
        .map((link) => link.textContent),
    ).toEqual(['Esta semana']);

    cleanup();
    renderControls({ isCurrentWeek: false });
    expect(
      weekNav()
        .getAllByRole('link')
        .filter((link) => link.hasAttribute('aria-current')),
    ).toHaveLength(0);
  });
});

describe('CalendarControls: filtros', () => {
  it('Todas y Mis valores, con Todas activa por defecto', () => {
    renderControls();

    expect(hrefs(filterNav())).toEqual([
      ['Todas', '/calendario?semana=2026-12-07'],
      ['Mis valores', '/calendario?semana=2026-12-07&ver=mios'],
    ]);
    expect(
      filterNav()
        .getAllByRole('link')
        .filter((link) => link.getAttribute('aria-current') === 'true')
        .map((link) => link.textContent),
    ).toEqual(['Todas']);
  });

  it('con ?ver=mios la activa es Mis valores', () => {
    renderControls({ mineOnly: true });

    expect(
      filterNav()
        .getAllByRole('link')
        .filter((link) => link.getAttribute('aria-current') === 'true')
        .map((link) => link.textContent),
    ).toEqual(['Mis valores']);
  });

  it('los filtros conservan la semana de la URL, y sin ella siguen sin llevarla', () => {
    renderControls({ weekParam: null, week: '2026-12-14' });

    expect(hrefs(filterNav())).toEqual([
      ['Todas', '/calendario'],
      ['Mis valores', '/calendario?ver=mios'],
    ]);
  });

  it('cada filtro conserva el otro', () => {
    renderControls({ includeAll: true, withoutFigures: 2 });

    expect(hrefs(filterNav()).map(([, href]) => href)).toEqual([
      '/calendario?semana=2026-12-07&todas=1',
      '/calendario?semana=2026-12-07&ver=mios&todas=1',
    ]);
  });

  it('ofrece incluir las empresas sin estimaciones, con cuántas son, y conserva semana y filtro', () => {
    renderControls({ withoutFigures: 37, mineOnly: false });

    const link = screen.getByRole('link', { name: 'Incluir empresas sin estimaciones (37)' });
    expect(link.getAttribute('href')).toBe('/calendario?semana=2026-12-07&todas=1');
  });

  it('con ellas incluidas, ofrece ocultarlas (quita ?todas=1)', () => {
    renderControls({ withoutFigures: 37, includeAll: true });

    const link = screen.getByRole('link', { name: 'Ocultar empresas sin estimaciones (37)' });
    expect(link.getAttribute('href')).toBe('/calendario?semana=2026-12-07');
  });

  it('si no hay ninguna sin estimaciones, no ofrece nada', () => {
    renderControls({ withoutFigures: 0 });

    expect(screen.queryByRole('link', { name: /sin estimaciones/ })).toBeNull();
  });
});
