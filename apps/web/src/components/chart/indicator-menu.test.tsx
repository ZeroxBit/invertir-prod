// @vitest-environment jsdom
import type { Timeframe } from '@invertir/shared';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IndicatorMenu } from './indicator-menu';
import { addIndicator } from './lib/indicators/config';
import {
  INDICATOR_KINDS,
  OVERLAY_KINDS,
  PANEL_KINDS,
  type IndicatorInstance,
  type IndicatorKind,
} from './lib/indicators/types';

afterEach(cleanup);

function renderMenu(instances: readonly IndicatorInstance[] = [], interval: Timeframe = '1d') {
  const onAdd = vi.fn();
  render(<IndicatorMenu instances={instances} interval={interval} onAdd={onAdd} />);
  return { onAdd, trigger: screen.getByRole('button', { name: /Indicadores/ }) };
}

const open = (trigger: HTMLElement) => fireEvent.click(trigger);
const item = (name: string) => screen.getByRole('menuitem', { name: new RegExp(`^${name}`) });
const items = () => screen.getAllByRole('menuitem');

function withAll(kinds: readonly IndicatorKind[], interval: Timeframe = '1d'): IndicatorInstance[] {
  let list: IndicatorInstance[] = [];
  for (const kind of kinds) {
    const result = addIndicator(list, kind, interval);
    if (result.ok) list = result.instances;
  }
  return list;
}

describe('apertura y cierre', () => {
  it('es un botón con menú, cerrado al principio', () => {
    const { trigger } = renderMenu();

    expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('un clic abre el menú y otro lo cierra', () => {
    const { trigger } = renderMenu();

    open(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('menu', { name: 'Añadir un indicador' })).toBeTruthy();
    expect(trigger.getAttribute('aria-controls')).toBe(screen.getByRole('menu').id);

    open(trigger);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('al abrir, el foco va a la primera opción', () => {
    const { trigger } = renderMenu();

    open(trigger);

    expect(document.activeElement).toBe(items()[0]);
    expect(items()[0]?.textContent).toContain('SMA');
  });

  it('un clic fuera lo cierra', () => {
    const { trigger } = renderMenu();
    open(trigger);

    fireEvent.pointerDown(document.body);

    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('un clic dentro del menú no lo cierra por sí solo', () => {
    const { trigger } = renderMenu();
    open(trigger);

    fireEvent.pointerDown(screen.getByRole('menu'));

    expect(screen.getByRole('menu')).toBeTruthy();
  });

  it('el botón muestra cuántos indicadores hay activos', () => {
    const { trigger } = renderMenu(withAll(['sma', 'rsi']));

    expect(trigger.textContent).toContain('2');
  });

  it('sin indicadores no muestra ningún número', () => {
    const { trigger } = renderMenu();

    expect(trigger.textContent).not.toMatch(/\d/);
  });
});

describe('opciones', () => {
  it('ofrece los 18 indicadores en dos grupos con su contador', () => {
    const { trigger } = renderMenu(withAll(['sma', 'ema', 'rsi']));
    open(trigger);

    expect(items()).toHaveLength(INDICATOR_KINDS.length);
    const overlays = screen.getByRole('group', { name: 'Sobre el precio (2/8)' });
    const panels = screen.getByRole('group', { name: 'En un panel propio (1/4)' });
    expect(within(overlays).getAllByRole('menuitem')).toHaveLength(OVERLAY_KINDS.length);
    expect(within(panels).getAllByRole('menuitem')).toHaveLength(PANEL_KINDS.length);
    expect(within(overlays).getByRole('menuitem', { name: /Bollinger/ })).toBeTruthy();
    expect(within(overlays).getByRole('menuitem', { name: /Parabolic SAR/ })).toBeTruthy();
    expect(within(panels).getByRole('menuitem', { name: /Ultimate Oscillator/ })).toBeTruthy();
    expect(within(panels).getByRole('menuitem', { name: /Bull\/Bear Power/ })).toBeTruthy();
  });

  it('elegir una opción añade ese indicador, cierra el menú y devuelve el foco al botón', () => {
    const { trigger, onAdd } = renderMenu();
    open(trigger);

    fireEvent.click(item('RSI'));

    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onAdd).toHaveBeenCalledWith('rsi');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('anuncia el indicador añadido a los lectores de pantalla', () => {
    const { trigger } = renderMenu();
    open(trigger);

    fireEvent.click(item('MACD'));

    expect(screen.getByRole('status').textContent).toBe('MACD 12, 26, 9 añadido al gráfico');
  });
});

describe('teclado', () => {
  it('flecha abajo en el botón abre el menú', () => {
    const { trigger } = renderMenu();

    fireEvent.keyDown(trigger, { key: 'ArrowDown' });

    expect(screen.getByRole('menu')).toBeTruthy();
    expect(document.activeElement).toBe(items()[0]);
  });

  it('flecha arriba en el botón también abre el menú', () => {
    const { trigger } = renderMenu();

    fireEvent.keyDown(trigger, { key: 'ArrowUp' });

    expect(screen.getByRole('menu')).toBeTruthy();
  });

  it('las flechas mueven el foco por las opciones, dando la vuelta en los extremos', () => {
    const { trigger } = renderMenu();
    open(trigger);
    const menu = screen.getByRole('menu');

    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(items()[1]);
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(items()[2]);
    fireEvent.keyDown(menu, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(items()[1]);
    fireEvent.keyDown(menu, { key: 'ArrowUp' });
    fireEvent.keyDown(menu, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(items()[items().length - 1]);
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(items()[0]);
  });

  it('Inicio y Fin saltan a la primera y a la última opción', () => {
    const { trigger } = renderMenu();
    open(trigger);
    const menu = screen.getByRole('menu');

    fireEvent.keyDown(menu, { key: 'End' });
    expect(document.activeElement).toBe(items()[items().length - 1]);
    fireEvent.keyDown(menu, { key: 'Home' });
    expect(document.activeElement).toBe(items()[0]);
  });

  it('Escape cierra el menú y devuelve el foco al botón', () => {
    const { trigger } = renderMenu();
    open(trigger);

    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });

    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('Tab cierra el menú sin retener el foco', () => {
    const { trigger } = renderMenu();
    open(trigger);

    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Tab' });

    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('Intro sobre una opción la elige (es un botón)', () => {
    const { trigger, onAdd } = renderMenu();
    open(trigger);
    const roc = item('ROC');
    roc.focus();

    fireEvent.click(roc);

    expect(onAdd).toHaveBeenCalledWith('roc');
  });

  it('las opciones se recorren solo con flechas (tabindex -1: Tab no las recorre)', () => {
    const { trigger } = renderMenu();
    open(trigger);

    for (const option of items()) expect(option.getAttribute('tabindex')).toBe('-1');
  });
});

describe('VWAP', () => {
  it.each(['1d', '1w', '1M'] as const)(
    'con velas de %s está deshabilitado y explica por qué',
    (interval) => {
      const { trigger, onAdd } = renderMenu([], interval);
      open(trigger);

      const vwap = item('VWAP');
      expect(vwap.getAttribute('aria-disabled')).toBe('true');
      const reason = document.getElementById(vwap.getAttribute('aria-describedby') ?? '');
      expect(reason?.textContent).toBe('Solo disponible con velas intradía (de 1m a 4h)');

      fireEvent.click(vwap);
      expect(onAdd).not.toHaveBeenCalled();
      expect(screen.getByRole('menu')).toBeTruthy();
    },
  );

  it.each(['1m', '5m', '15m', '30m', '1h', '4h'] as const)(
    'con velas de %s se puede añadir',
    (interval) => {
      const { trigger, onAdd } = renderMenu([], interval);
      open(trigger);

      const vwap = item('VWAP');
      expect(vwap.getAttribute('aria-disabled')).toBeNull();
      expect(vwap.getAttribute('aria-describedby')).toBeNull();
      fireEvent.click(vwap);

      expect(onAdd).toHaveBeenCalledWith('vwap');
    },
  );

  it('las demás opciones no se deshabilitan por ser diario', () => {
    const { trigger } = renderMenu([], '1d');
    open(trigger);

    const disabled = items().filter((option) => option.getAttribute('aria-disabled') === 'true');
    expect(disabled.map((option) => option.getAttribute('data-kind'))).toEqual(['vwap']);
  });

  it('el foco inicial salta una opción deshabilitada', () => {
    // Con todo lo superpuesto lleno, la primera opción disponible es la de los paneles.
    const { trigger } = renderMenu(withAll(Array(8).fill('sma')));
    open(trigger);

    expect(document.activeElement?.getAttribute('data-kind')).toBe('rsi');
  });
});

describe('límites', () => {
  const eightOverlays = (): IndicatorInstance[] => {
    let list: IndicatorInstance[] = [];
    for (let i = 0; i < 8; i += 1) {
      const result = addIndicator(list, 'sma', '1d', { period: 5 + i });
      if (result.ok) list = result.instances;
    }
    return list;
  };

  it('con 8 superpuestos las opciones del grupo se deshabilitan y un mensaje claro lo explica', () => {
    const { trigger, onAdd } = renderMenu(eightOverlays());
    open(trigger);

    const group = screen.getByRole('group', { name: 'Sobre el precio (8/8)' });
    expect(within(group).getByRole('note').textContent).toBe(
      'Máximo 8 indicadores sobre el precio: quita alguno para añadir otro',
    );
    for (const option of within(group).getAllByRole('menuitem')) {
      expect(option.getAttribute('aria-disabled')).toBe('true');
    }
    fireEvent.click(within(group).getByRole('menuitem', { name: /^EMA/ }));
    expect(onAdd).not.toHaveBeenCalled();
    // Los paneles siguen disponibles.
    expect(item('RSI').getAttribute('aria-disabled')).toBeNull();
  });

  it('cada opción bloqueada apunta al mensaje del máximo', () => {
    const { trigger } = renderMenu(eightOverlays());
    open(trigger);

    const ema = item('EMA');
    const note = document.getElementById(ema.getAttribute('aria-describedby') ?? '');
    expect(note?.textContent).toContain('Máximo 8');
  });

  it('con 4 paneles las opciones de los paneles se deshabilitan con su mensaje', () => {
    const { trigger, onAdd } = renderMenu(withAll(['rsi', 'macd', 'atr', 'obv']));
    open(trigger);

    const group = screen.getByRole('group', { name: 'En un panel propio (4/4)' });
    expect(within(group).getByRole('note').textContent).toBe(
      'Máximo 4 paneles de indicadores: quita alguno para añadir otro',
    );
    fireEvent.click(item('CCI'));
    expect(onAdd).not.toHaveBeenCalled();
    expect(item('SMA').getAttribute('aria-disabled')).toBeNull();
  });

  it('por debajo del máximo no hay mensajes', () => {
    const { trigger } = renderMenu(withAll(['sma', 'rsi']));
    open(trigger);

    expect(screen.queryByRole('note')).toBeNull();
  });
});

describe('uso con estado', () => {
  it('se puede añadir varias veces y el contador sube', () => {
    function Harness() {
      const [list, setList] = useState<IndicatorInstance[]>([]);
      return (
        <IndicatorMenu
          instances={list}
          interval="1d"
          onAdd={(kind) => {
            const result = addIndicator(list, kind, '1d');
            if (result.ok) setList(result.instances);
          }}
        />
      );
    }
    render(<Harness />);

    for (const name of ['SMA', 'SMA', 'RSI']) {
      fireEvent.click(screen.getByRole('button', { name: /Indicadores/ }));
      fireEvent.click(item(name));
    }

    expect(screen.getByRole('button', { name: /Indicadores/ }).textContent).toContain('3');
  });
});
