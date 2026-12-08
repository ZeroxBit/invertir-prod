import { openQuantities as computeOpenQuantities } from '@invertir/portfolio';

import type { OpenQuantitiesFn } from '../db/portfolio.store';

/**
 * Cantidades abiertas por instrumento a partir de las operaciones (`openQuantities` de
 * `@invertir/portfolio`: tiene en cuenta splits, compras y ventas, y descarta el "polvo"). Es el único
 * punto del worker que depende de ese paquete.
 */
export const openQuantities: OpenQuantitiesFn = computeOpenQuantities;
