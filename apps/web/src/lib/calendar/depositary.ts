/**
 * Palabras con las que el nombre de un instrumento dice que es un certificado de depósito (ADR o
 * ADS): `ADR` y `ADS` como palabras completas, `American Depositary`, `Depositary Share(s)` y
 * `Depositary Receipt(s)`. Sin distinguir mayúsculas.
 */
const DEPOSITARY_RECEIPT =
  /\b(?:ADR|ADS)\b|\bAmerican\s+Depositary\b|\bDepositary\s+(?:Share|Receipt)s?\b/i;

/**
 * ¿Es el nombre de un ADR/ADS, es decir, de una empresa extranjera que cotiza en EE.UU. mediante
 * certificados de depósito? Estas empresas informan en SU moneda (las chinas, en yuanes) y la fuente
 * no dice cuál: sirve para avisar de que sus cifras pueden no estar en dólares.
 *
 * Solo reconoce palabras completas: `Adrenalina Inc.` y `Shadrach Resources` no lo son. Sin nombre
 * (`null`, `undefined` o vacío) devuelve `false`.
 *
 * @example
 * isDepositaryReceipt('Alibaba Group Holding Ltd. ADR'); // true
 * isDepositaryReceipt('NIO Inc. American Depositary Shares, each representing one Class A ordinary share'); // true
 * isDepositaryReceipt('Apple Inc.'); // false
 */
export function isDepositaryReceipt(name: string | null | undefined): boolean {
  return typeof name === 'string' && DEPOSITARY_RECEIPT.test(name);
}
