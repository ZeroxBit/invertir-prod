// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ApiStatusBadge } from './api-status-badge';

afterEach(cleanup);

describe('ApiStatusBadge', () => {
  it.each([
    ['online', 'API en línea', 'bg-positive'],
    ['degraded', 'API con problemas (base de datos)', 'bg-warning'],
    ['offline', 'API no disponible', 'bg-negative'],
  ] as const)('muestra el texto y el color de %s', (state, label, dotClass) => {
    const { container } = render(<ApiStatusBadge state={state} label={label} />);

    expect(screen.getByText(label)).toBeTruthy();
    const dot = container.querySelector('[aria-hidden="true"]');
    expect(dot?.className).toContain(dotClass);
  });
});
