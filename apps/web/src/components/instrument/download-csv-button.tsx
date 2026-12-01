'use client';

export interface DownloadCsvButtonProps {
  /** Contenido del CSV (ya con el BOM de UTF-8 al principio). */
  content: string;
  /** Nombre del archivo que se descarga. */
  fileName: string;
}

/** Cuánto se espera para liberar la URL del Blob: Safari la necesita viva un momento tras el clic. */
const REVOKE_DELAY_MS = 1000;

/**
 * Descarga el CSV en el navegador: crea un Blob con el contenido, un enlace temporal con el
 * atributo `download` y lo pulsa. Es una aplicación local: el CSV ya viene hecho del servidor y
 * no pasa por ninguna otra ruta.
 */
export function DownloadCsvButton({ content, fileName }: DownloadCsvButtonProps) {
  function download() {
    const blob = new Blob([content], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.hidden = true;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
  }

  return (
    <button
      type="button"
      onClick={download}
      title={fileName}
      className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-md bg-accent px-4 text-sm font-medium text-accent-foreground hover:opacity-90 sm:h-8"
    >
      <svg
        viewBox="0 0 16 16"
        width="14"
        height="14"
        aria-hidden="true"
        focusable="false"
        className="fill-none stroke-current"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M8 2v8m0 0L5 7m3 3 3-3M3 13h10" />
      </svg>
      Descargar CSV
    </button>
  );
}
