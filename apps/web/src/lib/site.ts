/** Nombre del sitio, el que cierra el título de cada pestaña del navegador. */
export const SITE_NAME = 'Invertir Pro';

/**
 * Plantilla del título de las páginas: `%s · Invertir Pro`. La usa el layout raíz y también el de la
 * ficha de un instrumento: un layout que define `title` como texto corta la plantilla del raíz para
 * sus páginas hijas, así que debe repetirla en su propio `title.template`.
 */
export const TITLE_TEMPLATE = `%s · ${SITE_NAME}`;
