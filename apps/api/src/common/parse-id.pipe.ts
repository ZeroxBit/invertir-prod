import { BadRequestException, Injectable, type PipeTransform } from '@nestjs/common';

/** Mayor identificador admitido: el de una columna `INTEGER` de PostgreSQL. */
const MAX_ID = 2_147_483_647;

/** Valida el parámetro `:id` de una ruta: un entero positivo escrito en decimal (`"12"`, no `"1e1"`). */
@Injectable()
export class ParseIdPipe implements PipeTransform<string, number> {
  transform(value: string): number {
    if (!/^[1-9]\d{0,9}$/.test(value) || Number(value) > MAX_ID) {
      throw new BadRequestException('El id no es válido: debe ser un número entero mayor que cero');
    }
    return Number(value);
  }
}
