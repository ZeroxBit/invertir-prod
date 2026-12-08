import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import type { PortfolioTransaction, TransactionsResponse } from '@invertir/shared';

import { CacheControl } from '../common/cache-control';
import { ParseIdPipe } from '../common/parse-id.pipe';
import { TransactionsQueryDto } from './dto/transactions-query.dto';
import { ParseTransactionInputPipe } from './parse-transaction-input.pipe';
import type { TransactionData } from './transaction-input';
import { TransactionsService } from './transactions.service';

/** Operaciones del portafolio (compras, ventas, dividendos y splits), sin usuario. */
@Controller('portfolio/transactions')
export class TransactionsController {
  constructor(private readonly transactions: TransactionsService) {}

  @Get()
  @CacheControl('no-store')
  list(@Query() query: TransactionsQueryDto): Promise<TransactionsResponse> {
    return this.transactions.list(query);
  }

  /** 201 con la operación guardada. */
  @Post()
  @CacheControl('no-store')
  create(@Body(ParseTransactionInputPipe) body: TransactionData): Promise<PortfolioTransaction> {
    return this.transactions.create(body);
  }

  /** 200 con la operación reemplazada. */
  @Put(':id')
  @CacheControl('no-store')
  update(
    @Param('id', ParseIdPipe) id: number,
    @Body(ParseTransactionInputPipe) body: TransactionData,
  ): Promise<PortfolioTransaction> {
    return this.transactions.update(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @CacheControl('no-store')
  async remove(@Param('id', ParseIdPipe) id: number): Promise<void> {
    await this.transactions.remove(id);
  }
}
