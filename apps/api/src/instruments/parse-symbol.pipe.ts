import { BadRequestException, Injectable, type PipeTransform } from '@nestjs/common';
import { isValidSymbol, normalizeSymbol } from '@invertir/shared';

/**
 * Normaliza (`normalizeSymbol`) y valida (`isValidSymbol`) el parámetro `:symbol` de la ruta.
 * Si no es válido responde 400. Nest ya ha decodificado el parámetro, así que `EUR%2FUSD`
 * llega como `EUR/USD`.
 */
@Injectable()
export class ParseSymbolPipe implements PipeTransform<string, string> {
  transform(value: string): string {
    const symbol = normalizeSymbol(value);
    if (!isValidSymbol(symbol)) {
      throw new BadRequestException(
        'El símbolo no es válido: usa de 1 a 20 caracteres (letras, números, ".", "/" y "-"), por ejemplo AAPL, BRK.B o EUR/USD',
      );
    }
    return symbol;
  }
}
