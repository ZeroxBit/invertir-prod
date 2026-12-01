/** Une clases de CSS descartando los valores vacíos (`false`, `null`, `undefined`, `''`). */
export function cx(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(' ');
}
