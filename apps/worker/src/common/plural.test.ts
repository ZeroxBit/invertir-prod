import { describe, expect, it } from 'vitest';

import { counted } from './plural';

describe('counted', () => {
  it('usa el singular solo con 1', () => {
    expect(counted(1, 'favorito', 'favoritos')).toBe('1 favorito');
    expect(counted(0, 'favorito', 'favoritos')).toBe('0 favoritos');
    expect(counted(2, 'favorito', 'favoritos')).toBe('2 favoritos');
    expect(counted(1, 'ETF irlandés', 'ETF irlandeses')).toBe('1 ETF irlandés');
  });
});
