// @vitest-environment jsdom
import { WS_EVENTS } from '@invertir/shared';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RealtimeClient, setRealtimeClient } from '@/lib/realtime';
import { FakeSocket, flushMicrotasks, makeQuote } from '@/lib/realtime/test-utils';
import { KeyStats } from './key-stats';
import { makeForex, makeInstrument } from './test-fixtures';

let socket: FakeSocket;

beforeEach(() => {
  socket = new FakeSocket();
  setRealtimeClient(new RealtimeClient({ createSocket: () => socket }));
});

afterEach(() => {
  cleanup();
  setRealtimeClient(null);
});

/** Valor (`dd`) de la fila con esa etiqueta (`dt`), con los espacios duros normalizados. */
function value(label: string): string {
  const term = screen.getByText(label, { selector: 'dt' });
  return (term.nextElementSibling?.textContent ?? '').replaceAll(' ', ' ');
}

const labels = () => [...document.querySelectorAll('dt')].map((dt) => dt.textContent);

describe('KeyStats', () => {
  it('es una región con título y una lista de definiciones', () => {
    render(<KeyStats instrument={makeInstrument()} />);

    const region = screen.getByRole('region', { name: 'Datos clave' });
    expect(region.querySelectorAll('dl')).toHaveLength(1);
    expect(region.querySelectorAll('dt').length).toBe(region.querySelectorAll('dd').length);
  });

  it('muestra todas las filas de una acción, en orden', () => {
    render(<KeyStats instrument={makeInstrument({ isin: 'US0378331005' })} />);

    expect(labels()).toEqual([
      'Precio',
      'Cierre anterior',
      'Rango del día',
      'Rango de 52 semanas',
      'Volumen',
      'Volumen medio (30 sesiones)',
      'Divisa',
      'Bolsa',
      'ISIN',
      'Tipo',
      'Sesiones con datos',
    ]);
  });

  it('formatea los valores', () => {
    render(<KeyStats instrument={makeInstrument({ isin: 'US0378331005' })} />);

    expect(value('Precio')).toBe('USD 353.20');
    expect(value('Cierre anterior')).toBe('USD 351.58');
    expect(value('Volumen')).toBe('1.8 M');
    expect(value('Volumen medio (30 sesiones)')).toBe('48.1 M');
    expect(value('Divisa')).toBe('USD');
    expect(value('Bolsa')).toBe('NASDAQ (XNGS)');
    expect(value('ISIN')).toBe('US0378331005');
    expect(value('Tipo')).toBe('Acción');
    expect(value('Sesiones con datos')).toBe('260');
  });

  it('el rango del día y el de 52 semanas tienen su barra con el precio actual', () => {
    render(<KeyStats instrument={makeInstrument()} />);

    const day = screen.getByRole('meter', { name: 'Posición del precio en el rango del día' });
    expect(day.getAttribute('aria-valuemin')).toBe('353');
    expect(day.getAttribute('aria-valuemax')).toBe('353.72');
    expect(day.getAttribute('aria-valuenow')).toBe('353.2');
    expect(day.querySelector<HTMLElement>('[data-position]')?.style.left).toMatch(/^27\.7/);

    const year = screen.getByRole('meter', {
      name: 'Posición del precio en el rango de 52 semanas',
    });
    expect(year.getAttribute('aria-valuemin')).toBe('272.44');
    expect(year.getAttribute('aria-valuemax')).toBe('389.13');
    expect(year.querySelector<HTMLElement>('[data-position]')?.style.left).toMatch(/^69\.2/);

    expect(value('Rango del día')).toContain('USD 353.00');
    expect(value('Rango del día')).toContain('USD 353.72');
    expect(value('Rango de 52 semanas')).toContain('USD 272.44');
    expect(value('Rango de 52 semanas')).toContain('USD 389.13');
  });

  it('sin ISIN no hay fila de ISIN', () => {
    render(<KeyStats instrument={makeInstrument()} />);

    expect(labels()).not.toContain('ISIN');
  });

  it('en una divisa no hay volumen ni volumen medio, y no lleva moneda', () => {
    render(<KeyStats instrument={makeForex()} />);

    expect(labels()).not.toContain('Volumen');
    expect(labels()).not.toContain('Volumen medio (30 sesiones)');
    expect(value('Precio')).toBe('1.08058');
    expect(value('Cierre anterior')).toBe('1.08742');
    expect(value('Bolsa')).toBe('FOREX');
    expect(value('Tipo')).toBe('Divisa');
  });

  it('oculta el volumen si es 0 o null y el volumen medio si es null', () => {
    render(
      <KeyStats
        instrument={makeInstrument({
          quote: makeQuote('AAPL', { volume: 0 }),
          stats: {
            fiftyTwoWeekHigh: 389,
            fiftyTwoWeekLow: 272,
            averageVolume30d: null,
            sessions: 260,
          },
        })}
      />,
    );

    expect(labels()).not.toContain('Volumen');
    expect(labels()).not.toContain('Volumen medio (30 sesiones)');
    expect(labels()).toContain('Rango de 52 semanas');
  });

  it('sin estadísticas (sin velas) oculta el rango de 52 semanas, el volumen medio y las sesiones', () => {
    render(<KeyStats instrument={makeInstrument({ stats: null })} />);

    expect(labels()).not.toContain('Rango de 52 semanas');
    expect(labels()).not.toContain('Volumen medio (30 sesiones)');
    expect(labels()).not.toContain('Sesiones con datos');
    expect(labels()).toContain('Rango del día');
  });

  it('sin cotización muestra guiones y oculta el rango del día y el volumen', () => {
    render(<KeyStats instrument={makeInstrument({ quote: null, tracked: false, stats: null })} />);

    expect(value('Precio')).toBe('—');
    expect(value('Cierre anterior')).toBe('—');
    expect(labels()).not.toContain('Rango del día');
    expect(labels()).not.toContain('Volumen');
    expect(screen.queryByRole('meter')).toBeNull();
    // Los datos fijos siguen.
    expect(value('Divisa')).toBe('USD');
    expect(value('Tipo')).toBe('Acción');
  });

  it('el rango de 52 semanas no tiene marcador si no hay precio', () => {
    render(<KeyStats instrument={makeInstrument({ quote: null })} />);

    expect(
      screen.queryByRole('meter', { name: 'Posición del precio en el rango de 52 semanas' }),
    ).toBeNull();
    expect(value('Rango de 52 semanas')).toContain('USD 272.44');
  });

  it('se actualiza en vivo: precio, cierre anterior, rango del día, marcador y volumen', async () => {
    render(<KeyStats instrument={makeInstrument()} />);
    await act(async () => {
      socket.receive('connect');
      await flushMicrotasks();
    });

    act(() => {
      socket.receive(
        WS_EVENTS.quote,
        makeQuote('AAPL', {
          price: 354,
          previousClose: 351.58,
          dayHigh: 354,
          dayLow: 353,
          volume: 2_500_000,
          minutes: 5,
        }),
      );
    });

    expect(value('Precio')).toBe('USD 354.00');
    expect(value('Volumen')).toBe('2.5 M');
    const day = screen.getByRole('meter', { name: 'Posición del precio en el rango del día' });
    expect(day.getAttribute('aria-valuenow')).toBe('354');
    expect(day.querySelector<HTMLElement>('[data-position]')?.style.left).toBe('100%');
    expect(within(day.parentElement as HTMLElement).getByText('USD 354.00')).toBeTruthy();
  });
});
