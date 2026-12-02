// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IndicatorReadout } from './indicator-layer';
import { IndicatorLegend, type IndicatorLegendProps } from './indicator-legend';
import { defaultParams } from './lib/indicators/definitions';
import type { IndicatorInstance, IndicatorKind } from './lib/indicators/types';

afterEach(cleanup);

const inst = (
  kind: IndicatorKind,
  n = 1,
  slot = 0,
  params: Record<string, number> = { ...defaultParams(kind) },
): IndicatorInstance => ({ id: `${kind}-${n}`, kind, params, slot });

const sma20 = inst('sma', 1, 0, { period: 20 });
const sma50 = inst('sma', 2, 1, { period: 50 });
const rsi = inst('rsi', 1, 2);
const macd = inst('macd', 1, 3);

const READOUTS: Record<string, IndicatorReadout[]> = {
  'sma-1': [{ key: 'value', label: '', value: 350.123 }],
  'sma-2': [{ key: 'value', label: '', value: null }],
  'rsi-1': [{ key: 'value', label: '', value: 62.3456 }],
  'macd-1': [
    { key: 'histogram', label: 'Hist.', value: 0.25 },
    { key: 'macd', label: 'MACD', value: 1.2 },
    { key: 'signal', label: 'Señal', value: 0.95 },
  ],
};

function setup(over: Partial<IndicatorLegendProps> = {}) {
  const props: IndicatorLegendProps = {
    instances: [sma20, sma50, rsi, macd],
    readouts: READOUTS,
    colors: { 'sma-1': '#7c3aed', 'sma-2': '#b45309', 'rsi-1': '#2563eb', 'macd-1': '#db2777' },
    interval: '1d',
    decimals: 2,
    onUpdate: vi.fn(),
    onRemove: vi.fn(),
    fallbackFocus: vi.fn(),
    ...over,
  };
  render(<IndicatorLegend {...props} />);
  return props;
}

const chip = (id: string) => document.querySelector(`[data-indicator="${id}"]`) as HTMLElement;

describe('chips', () => {
  it('uno por indicador activo, con su nombre y parámetros', () => {
    setup();

    const list = screen.getByRole('list', { name: 'Indicadores activos' });
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((li) => li.querySelector('.font-medium')?.textContent),
    ).toEqual(['SMA 20', 'SMA 50', 'RSI 14', 'MACD 12, 26, 9']);
  });

  it('muestra el valor bajo el cursor (o el último), formateado según el indicador', () => {
    setup({ decimals: 2 });

    expect(chip('sma-1').textContent).toContain('350.12');
    expect(chip('rsi-1').textContent).toContain('62.35');
  });

  it('con los decimales del precio en medias y con 2 en los osciladores', () => {
    setup({ decimals: 5 });

    expect(chip('sma-1').textContent).toContain('350.12300');
    expect(chip('rsi-1').textContent).toContain('62.35');
    expect(chip('rsi-1').textContent).not.toContain('62.34560');
  });

  it('un valor que aún no existe (arranque del indicador) es un guion, no un 0', () => {
    setup();

    expect(chip('sma-2').textContent).toContain('—');
    expect(chip('sma-2').textContent).not.toMatch(/\b0\b/);
  });

  it('los indicadores de varias líneas dan cada valor con su etiqueta', () => {
    setup();

    const lines = [...chip('macd-1').querySelectorAll('[data-line]')].map(
      (line) => line.textContent,
    );
    expect(lines).toEqual(['Hist.0.25', 'MACD1.20', 'Señal0.95']);
  });

  it('el punto de cada chip lleva el color del indicador en el gráfico', () => {
    setup();

    expect(chip('sma-1').querySelector<HTMLElement>('[data-color]')?.dataset.color).toBe('#7c3aed');
    expect(chip('macd-1').querySelector<HTMLElement>('[data-color]')?.style.backgroundColor).toBe(
      'rgb(219, 39, 119)',
    );
  });

  it('sin indicadores no pinta nada', () => {
    setup({ instances: [], readouts: {}, colors: {} });

    expect(screen.queryByRole('list')).toBeNull();
  });

  it('un VWAP con velas diarias lo dice en el chip, sin valores', () => {
    setup({ instances: [inst('vwap')], readouts: { 'vwap-1': [] }, interval: '1d' });

    expect(chip('vwap-1').textContent).toContain('solo intradía');
    expect(chip('vwap-1').querySelector('[data-line]')).toBeNull();
  });

  it('un VWAP intradía da su valor', () => {
    setup({
      instances: [inst('vwap')],
      readouts: { 'vwap-1': [{ key: 'value', label: '', value: 353.4 }] },
      interval: '5m',
    });

    expect(chip('vwap-1').textContent).toContain('353.40');
    expect(chip('vwap-1').textContent).not.toContain('solo intradía');
  });

  it('el OBV se escribe en volumen compacto', () => {
    setup({
      instances: [inst('obv')],
      readouts: { 'obv-1': [{ key: 'value', label: '', value: 12_345_678 }] },
    });

    expect(chip('obv-1').textContent?.replaceAll(' ', ' ')).toContain('12.3 M');
  });
});

describe('quitar', () => {
  it('el botón "Quitar" llama a onRemove con el id', () => {
    const props = setup();

    fireEvent.click(screen.getByRole('button', { name: 'Quitar SMA 50' }));

    expect(props.onRemove).toHaveBeenCalledWith('sma-2');
  });

  it('anuncia el indicador quitado', () => {
    setup();

    fireEvent.click(screen.getByRole('button', { name: 'Quitar RSI 14' }));

    expect(screen.getByRole('status').textContent).toBe('RSI 14 quitado del gráfico');
  });

  it('tras quitar uno el foco pasa al botón de quitar del siguiente chip (o el anterior)', () => {
    function Harness() {
      const [list, setList] = useState([sma20, sma50, rsi]);
      return (
        <IndicatorLegend
          instances={list}
          readouts={{}}
          colors={{}}
          interval="1d"
          decimals={2}
          onUpdate={() => {}}
          onRemove={(id) => setList((current) => current.filter((i) => i.id !== id))}
        />
      );
    }
    render(<Harness />);

    fireEvent.click(screen.getByRole('button', { name: 'Quitar SMA 50' }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Quitar RSI 14' }));

    fireEvent.click(screen.getByRole('button', { name: 'Quitar RSI 14' }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Quitar SMA 20' }));
  });

  it('al quitar el último, el foco va al fallback (el botón del menú)', () => {
    const fallbackFocus = vi.fn();
    function Harness() {
      const [list, setList] = useState([sma20]);
      return (
        <IndicatorLegend
          instances={list}
          readouts={{}}
          colors={{}}
          interval="1d"
          decimals={2}
          onUpdate={() => {}}
          onRemove={() => setList([])}
          fallbackFocus={fallbackFocus}
        />
      );
    }
    render(<Harness />);

    fireEvent.click(screen.getByRole('button', { name: 'Quitar SMA 20' }));

    expect(fallbackFocus).toHaveBeenCalledTimes(1);
  });
});

describe('editar', () => {
  const edit = (name: string) =>
    fireEvent.click(screen.getByRole('button', { name: `Editar ${name}` }));
  const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
  const type = (label: string, value: string) =>
    fireEvent.change(field(label), { target: { value } });

  it('los que no tienen parámetros (VWAP, OBV) no tienen botón de editar', () => {
    setup({ instances: [inst('vwap'), inst('obv')], readouts: {}, colors: {} });

    expect(screen.queryByRole('button', { name: /Editar/ })).toBeNull();
    expect(screen.getAllByRole('button', { name: /Quitar/ })).toHaveLength(2);
  });

  it('abre un diálogo con los campos de ese indicador y el foco en el primero', () => {
    setup();

    edit('MACD 12, 26, 9');

    const dialog = screen.getByRole('dialog', { name: 'Editar MACD 12, 26, 9' });
    expect(
      within(dialog)
        .getAllByRole('spinbutton')
        .map((input) => (input as HTMLInputElement).value),
    ).toEqual(['12', '26', '9']);
    expect(document.activeElement).toBe(field('Rápida'));
    expect(
      screen.getByRole('button', { name: 'Editar MACD 12, 26, 9' }).getAttribute('aria-expanded'),
    ).toBe('true');
  });

  it('cada campo lleva los límites del parámetro', () => {
    setup();
    edit('SMA 20');

    const input = field('Periodo');
    expect([input.min, input.max, input.step, input.inputMode]).toEqual([
      '2',
      '400',
      '1',
      'numeric',
    ]);
  });

  it('Aplicar con valores válidos llama a onUpdate y cierra el diálogo', () => {
    const props = setup();
    edit('SMA 20');

    type('Periodo', '200');
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }));

    expect(props.onUpdate).toHaveBeenCalledWith('sma-1', { period: 200 });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Intro en un campo también aplica', () => {
    const props = setup();
    edit('RSI 14');

    type('Periodo', '21');
    fireEvent.submit(field('Periodo').closest('form') as HTMLFormElement);

    expect(props.onUpdate).toHaveBeenCalledWith('rsi-1', { period: 21 });
  });

  it('valida: fuera de rango muestra el error y no aplica', () => {
    const props = setup();
    edit('SMA 20');

    type('Periodo', '1');
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }));

    expect(props.onUpdate).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(field('Periodo').getAttribute('aria-invalid')).toBe('true');
    const error = document.getElementById(field('Periodo').getAttribute('aria-describedby') ?? '');
    expect(error?.textContent).toBe('Periodo debe estar entre 2 y 400');
  });

  it('valida: un campo vacío o con texto no es un 0, es un error', () => {
    const props = setup();
    edit('SMA 20');

    type('Periodo', '');
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }));

    expect(props.onUpdate).not.toHaveBeenCalled();
    expect(
      document.getElementById(field('Periodo').getAttribute('aria-describedby') ?? '')?.textContent,
    ).toBe('Periodo debe ser un número');
  });

  it('valida: un decimal en un periodo entero', () => {
    const props = setup();
    edit('SMA 20');

    type('Periodo', '20.5');
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }));

    expect(props.onUpdate).not.toHaveBeenCalled();
    expect(
      document.getElementById(field('Periodo').getAttribute('aria-describedby') ?? '')?.textContent,
    ).toBe('Periodo debe ser un número entero');
  });

  it('valida las reglas entre campos (MACD: rápida menor que la lenta)', () => {
    const props = setup();
    edit('MACD 12, 26, 9');

    type('Rápida', '30');
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }));

    expect(props.onUpdate).not.toHaveBeenCalled();
    expect(
      document.getElementById(field('Rápida').getAttribute('aria-describedby') ?? '')?.textContent,
    ).toBe('La media rápida debe ser menor que la lenta');
  });

  it('tras un primer intento fallido, corrige los errores al escribir', () => {
    setup();
    edit('SMA 20');
    type('Periodo', '1');
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }));
    expect(field('Periodo').getAttribute('aria-invalid')).toBe('true');

    type('Periodo', '10');

    expect(field('Periodo').getAttribute('aria-invalid')).toBeNull();
  });

  it('antes de aplicar no se muestran errores mientras se escribe', () => {
    setup();
    edit('SMA 20');

    type('Periodo', '1');

    expect(field('Periodo').getAttribute('aria-invalid')).toBeNull();
  });

  it('acepta decimales donde corresponde (Bollinger: desviaciones)', () => {
    const props = setup({ instances: [inst('bollinger')], readouts: {}, colors: {} });
    edit('Bollinger 20, 2');

    type('Desviaciones', '2.5');
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }));

    expect(props.onUpdate).toHaveBeenCalledWith('bollinger-1', { period: 20, mult: 2.5 });
  });

  it('Escape cierra el diálogo sin cambios y devuelve el foco al botón de editar', () => {
    const props = setup();
    edit('SMA 20');
    type('Periodo', '99');

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(props.onUpdate).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Editar SMA 20' }));
  });

  it('Cancelar hace lo mismo', () => {
    const props = setup();
    edit('RSI 14');

    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(props.onUpdate).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Editar RSI 14' }));
  });

  it('aplicar devuelve el foco al botón de editar y anuncia el cambio', () => {
    function Harness() {
      const [list, setList] = useState([sma20]);
      return (
        <IndicatorLegend
          instances={list}
          readouts={{}}
          colors={{}}
          interval="1d"
          decimals={2}
          onUpdate={(id, params) =>
            setList((current) => current.map((i) => (i.id === id ? { ...i, params } : i)))
          }
          onRemove={() => {}}
        />
      );
    }
    render(<Harness />);
    edit('SMA 20');

    type('Periodo', '50');
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }));

    expect(screen.getByRole('button', { name: 'Editar SMA 50' })).toBe(document.activeElement);
    expect(screen.getByRole('status').textContent).toBe('SMA 50 actualizado');
  });

  it('abrir otro editor sustituye al anterior y volver a pulsar el mismo lo cierra', () => {
    setup();

    edit('SMA 20');
    edit('RSI 14');
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.getByRole('dialog', { name: 'Editar RSI 14' })).toBeTruthy();

    edit('RSI 14');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('el campo conserva el valor actual del indicador (no el de por defecto)', () => {
    setup({ instances: [sma50], readouts: {}, colors: {} });
    edit('SMA 50');

    expect(field('Periodo').value).toBe('50');
  });
});
