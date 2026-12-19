import { describe, expect, it } from 'vitest';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  PDF_AVATAR_MAX_PX,
  PDF_CHART_JPEG_QUALITY,
  PDF_CHART_SCALE,
  PDF_IMAGE_COMPRESSION,
  createOptimizedPdfDoc,
  getOptimizedPdfOptions,
} from './pdfExport';

describe('pdfExport optimization', () => {
  it('configures compressed PDF stream, balanced 1.5x chart scale, and medium JPEG compression', () => {
    const opts = getOptimizedPdfOptions();
    expect(opts.compress).toBe(true);
    expect(opts.format).toBe('a4');
    expect(opts.unit).toBe('mm');
    expect(PDF_CHART_SCALE).toBe(1.5);
    expect(PDF_CHART_JPEG_QUALITY).toBeGreaterThanOrEqual(0.7);
    expect(PDF_CHART_JPEG_QUALITY).toBeLessThanOrEqual(0.85);
    expect(PDF_AVATAR_MAX_PX).toBeLessThanOrEqual(200);
    expect(PDF_IMAGE_COMPRESSION).toBe('MEDIUM');

    const doc = createOptimizedPdfDoc(jsPDF);
    doc.setFontSize(14);
    doc.text('DriveCash', 15, 20);
    autoTable(doc, {
      startY: 30,
      head: [['Data', 'Tipo', 'Categoria', 'Valor']],
      body: [
        ['01/12/2026', 'RECEITA', 'Uber', 'R$ 320,00'],
        ['02/12/2026', 'DESPESA', 'Combustível', 'R$ 110,00'],
        ['03/12/2026', 'RECEITA', '99', 'R$ 240,00'],
        ['04/12/2026', 'DESPESA', 'Manutenção', 'R$ 85,00'],
        ['05/12/2026', 'RECEITA', 'Uber', 'R$ 410,00'],
        ['06/12/2026', 'DESPESA', 'Alimentação', 'R$ 35,00'],
      ],
    });
    const out = doc.output('arraybuffer');
    expect(out.byteLength).toBeGreaterThan(1000);
    expect(out.byteLength).toBeLessThan(500 * 1024);
  });
});
