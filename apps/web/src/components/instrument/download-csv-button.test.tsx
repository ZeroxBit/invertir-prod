// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CSV_BOM } from './lib/csv';
import { DownloadCsvButton } from './download-csv-button';

const createObjectURL = vi.fn((blob: Blob) => (void blob, 'blob:test-url'));
const revokeObjectURL = vi.fn();
let clicked: Array<{ download: string; href: string; attached: boolean }>;

beforeEach(() => {
  clicked = [];
  Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, configurable: true });
  Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectURL, configurable: true });
  // jsdom no navega: se anota el enlace que se pulsa.
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    clicked.push({ download: this.download, href: this.href, attached: this.isConnected });
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  createObjectURL.mockClear();
  revokeObjectURL.mockClear();
});

const CONTENT = `${CSV_BOM}Fecha,Apertura\r\n2026-12-01,110\r\n`;

describe('DownloadCsvButton', () => {
  it('es un botón "Descargar CSV" con el nombre del archivo como ayuda', () => {
    render(
      <DownloadCsvButton content={CONTENT} fileName="AAPL_diario_2026-09-01_2026-12-01.csv" />,
    );

    const button = screen.getByRole('button', { name: 'Descargar CSV' });
    expect(button.getAttribute('title')).toBe('AAPL_diario_2026-09-01_2026-12-01.csv');
  });

  it('al pulsarlo crea un Blob CSV en UTF-8 con el BOM y el contenido tal cual', async () => {
    render(<DownloadCsvButton content={CONTENT} fileName="x.csv" />);

    fireEvent.click(screen.getByRole('button', { name: 'Descargar CSV' }));

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const blob = createObjectURL.mock.calls[0]?.[0] as Blob;
    expect(blob.type).toBe('text/csv;charset=utf-8');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    // BOM de UTF-8: EF BB BF
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes)).toBe(CONTENT);
  });

  it('pulsa un enlace con el atributo download y el nombre, y lo quita después', () => {
    render(
      <DownloadCsvButton content={CONTENT} fileName="EUR_USD_semanal_2025-12-01_2026-12-01.csv" />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Descargar CSV' }));

    expect(clicked).toEqual([
      {
        download: 'EUR_USD_semanal_2025-12-01_2026-12-01.csv',
        href: 'blob:test-url',
        attached: true,
      },
    ]);
    expect(document.querySelector('a[download]')).toBeNull();
  });

  it('libera la URL del Blob un momento después', () => {
    vi.useFakeTimers();
    render(<DownloadCsvButton content={CONTENT} fileName="x.csv" />);

    fireEvent.click(screen.getByRole('button', { name: 'Descargar CSV' }));
    expect(revokeObjectURL).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1000));

    expect(revokeObjectURL).toHaveBeenCalledWith('blob:test-url');
  });
});
