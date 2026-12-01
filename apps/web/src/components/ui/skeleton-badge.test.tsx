// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Badge } from './badge';
import { Skeleton } from './skeleton';

afterEach(cleanup);

describe('Skeleton', () => {
  it('es decorativo y se anima solo si el usuario no pide menos movimiento', () => {
    const { container } = render(<Skeleton className="h-4 w-24" />);

    const skeleton = container.firstElementChild as HTMLElement;
    expect(skeleton.getAttribute('aria-hidden')).toBe('true');
    expect(skeleton.className).toContain('motion-safe:animate-pulse');
    expect(skeleton.className).toContain('h-4 w-24');
  });
});

describe('Badge', () => {
  it('es neutral por defecto', () => {
    render(<Badge>Próximamente</Badge>);

    expect(screen.getByText('Próximamente').className).toContain('text-muted-foreground');
  });

  it.each([
    ['info', 'text-accent'],
    ['positive', 'text-positive'],
    ['negative', 'text-negative'],
    ['warning', 'text-warning'],
  ] as const)('la variante %s usa el color %s', (variant, textClass) => {
    render(<Badge variant={variant}>Etiqueta</Badge>);

    expect(screen.getByText('Etiqueta').className).toContain(textClass);
  });
});
