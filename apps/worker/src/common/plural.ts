/**
 * Elige la forma singular o plural de un sustantivo según la cantidad y la antepone: `1 favorito`,
 * `0 favoritos`, `2 favoritos`.
 */
export function counted(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}
