// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { InfoTip } from './info-tip';

afterEach(cleanup);

describe('InfoTip', () => {
  it('es un botón con nombre y la explicación es su descripción accesible', () => {
    render(<InfoTip term="Capital neto aportado">Lo que pusiste menos lo que sacaste.</InfoTip>);
    const button = screen.getByRole('button', { name: 'Qué es: Capital neto aportado' });
    const tooltip = document.getElementById(button.getAttribute('aria-describedby')!);
    expect(tooltip?.getAttribute('role')).toBe('tooltip');
    expect(tooltip?.textContent).toBe('Lo que pusiste menos lo que sacaste.');
    expect(tooltip?.hidden).toBe(true);
    expect(button.getAttribute('aria-expanded')).toBe('false');
  });

  it('se abre con el foco, con el clic y con el ratón, y Escape lo cierra', () => {
    render(<InfoTip term="No realizada">Todavía no vendiste.</InfoTip>);
    const button = screen.getByRole('button', { name: 'Qué es: No realizada' });
    const tooltip = document.getElementById(button.getAttribute('aria-describedby')!)!;

    fireEvent.focus(button);
    expect(tooltip.hidden).toBe(false);
    expect(button.getAttribute('aria-expanded')).toBe('true');

    fireEvent.keyDown(button, { key: 'Escape' });
    expect(tooltip.hidden).toBe(true);

    fireEvent.mouseEnter(button.parentElement!);
    expect(tooltip.hidden).toBe(false);
    fireEvent.mouseLeave(button.parentElement!);
    expect(tooltip.hidden).toBe(true);

    fireEvent.click(button);
    expect(tooltip.hidden).toBe(false);
    fireEvent.click(button);
    expect(tooltip.hidden).toBe(true);
  });
});
