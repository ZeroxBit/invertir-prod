import {
  PORTFOLIO_CURRENCIES,
  PORTFOLIO_RANGES,
  type PortfolioCurrency,
  type PortfolioRange,
} from '@invertir/shared';
import { IsIn, IsOptional } from 'class-validator';

/** Divisa por defecto de los totales. */
export const DEFAULT_PORTFOLIO_CURRENCY: PortfolioCurrency = 'USD';

/** Rango por defecto de la serie histórica. */
export const DEFAULT_PORTFOLIO_RANGE: PortfolioRange = '1Y';

const CURRENCY_ERROR = `currency debe ser uno de: ${PORTFOLIO_CURRENCIES.join(', ')}`;

/** Parámetros de consulta de `GET /portfolio`. */
export class PortfolioQueryDto {
  /** Divisa de los totales: `USD` (por defecto) o `MXN`. */
  @IsOptional()
  @IsIn(PORTFOLIO_CURRENCIES, { message: CURRENCY_ERROR })
  currency?: PortfolioCurrency;
}

/** Parámetros de consulta de `GET /portfolio/history`. */
export class PortfolioHistoryQueryDto {
  /** Divisa de los valores: `USD` (por defecto) o `MXN`. */
  @IsOptional()
  @IsIn(PORTFOLIO_CURRENCIES, { message: CURRENCY_ERROR })
  currency?: PortfolioCurrency;

  /** Rango de la serie: `1Y` por defecto. */
  @IsOptional()
  @IsIn(PORTFOLIO_RANGES, { message: `range debe ser uno de: ${PORTFOLIO_RANGES.join(', ')}` })
  range?: PortfolioRange;
}
