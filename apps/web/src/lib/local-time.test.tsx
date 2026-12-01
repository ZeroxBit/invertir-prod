// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocalTime } from './local-time';

const ISO = '2026-11-30T20:35:00.000Z';

beforeEach(() => {
  // La zona del "navegador" de la prueba: Ciudad de México (GMT-6 en noviembre).
  vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
    timeZone: 'America/Mexico_City',
  } as Intl.ResolvedDateTimeFormatOptions);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('LocalTime', () => {
  it('en el navegador muestra la hora en la zona del navegador', () => {
    const { container } = render(<LocalTime iso={ISO} />);

    const time = container.querySelector('time');
    expect(time?.textContent).toBe('30 nov 2026, 14:35 GMT-6');
    expect(time?.getAttribute('datetime')).toBe(ISO);
  });

  it('en el servidor muestra la hora en UTC, indicándolo', () => {
    const html = renderToString(<LocalTime iso={ISO} />);

    expect(html).toContain('30 nov 2026, 20:35 UTC');
    expect(html).toContain(`dateTime="${ISO}"`);
  });

  it('al hidratar no hay diferencias con el HTML del servidor y luego pasa a la hora local', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const container = document.createElement('div');
    container.innerHTML = renderToString(<LocalTime iso={ISO} />);
    document.body.append(container);
    expect(container.textContent).toBe('30 nov 2026, 20:35 UTC');

    await act(async () => {
      hydrateRoot(container, <LocalTime iso={ISO} />);
    });

    expect(consoleError).not.toHaveBeenCalled();
    expect(container.textContent).toBe('30 nov 2026, 14:35 GMT-6');
    container.remove();
  });

  it('puede mostrar solo la hora', () => {
    const { container } = render(<LocalTime iso={ISO} format="time" />);

    expect(container.querySelector('time')?.textContent).toBe('14:35 GMT-6');
  });

  it('con una fecha inválida muestra una raya y no pone datetime', () => {
    const { container } = render(<LocalTime iso="ayer" />);

    const time = container.querySelector('time');
    expect(time?.textContent).toBe('—');
    expect(time?.hasAttribute('datetime')).toBe(false);
  });
});
