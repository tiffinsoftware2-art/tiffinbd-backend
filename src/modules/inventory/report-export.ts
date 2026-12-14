import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';

// Small helpers that turn tables into an Excel file or a PDF. The Stock
// Report and the Purchases list both use them, so the two exports look alike.

export type Align = 'left' | 'right';
export interface Col {
  header: string;
  // Relative width (Excel characters; PDF share of the page).
  width: number;
  align?: Align;
  // 'money' and 'qty' get number formats in Excel and thousands separators in PDF.
  kind?: 'text' | 'money' | 'qty';
}
export type Cell = string | number | null;
export interface Table {
  title: string;
  note?: string;
  columns: Col[];
  rows: Cell[][];
  // Shown bold under the rows (e.g. totals).
  footer?: Cell[];
}
export interface ReportDoc {
  title: string;
  // Lines under the title: period, scope, who made it.
  lines: string[];
  tables: Table[];
}

const BRAND = '#E8590C';
const INK = '#111827';
const MUTED = '#6b7280';
const LINE = '#e5e7eb';

const fmtMoney = (n: number) =>
  n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtQty = (n: number) =>
  n.toLocaleString('en-IN', { maximumFractionDigits: 3 });

function show(c: Cell, kind: Col['kind']): string {
  if (c === null || c === undefined) return '';
  if (typeof c === 'number') return kind === 'money' ? fmtMoney(c) : fmtQty(c);
  return c;
}

// Excel sheet names: max 31 chars, none of  \ / ? * [ ] :
const sheetName = (s: string) => s.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31);

export async function buildXlsx(doc: ReportDoc): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'TiffinBD';
  wb.created = new Date();
  for (const t of doc.tables) {
    const ws = wb.addWorksheet(sheetName(t.title));
    ws.addRow([doc.title]).font = { bold: true, size: 14 };
    for (const l of doc.lines) ws.addRow([l]).font = { color: { argb: 'FF6B7280' } };
    if (t.note) ws.addRow([t.note]).font = { italic: true };
    ws.addRow([]);
    const head = ws.addRow(t.columns.map((c) => c.header));
    head.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    head.eachCell((cell) => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8590C' } };
    });
    t.columns.forEach((c, i) => {
      const col = ws.getColumn(i + 1);
      col.width = Math.max(10, c.width);
      if (c.align === 'right') col.alignment = { horizontal: 'right' };
    });
    const numFmt = (c: Col) =>
      c.kind === 'money' ? '#,##0.00' : c.kind === 'qty' ? '#,##0.###' : undefined;
    for (const r of t.rows) {
      const row = ws.addRow(r);
      t.columns.forEach((c, i) => {
        const f = numFmt(c);
        if (f) row.getCell(i + 1).numFmt = f;
      });
    }
    if (t.footer) {
      const row = ws.addRow(t.footer);
      row.font = { bold: true };
      t.columns.forEach((c, i) => {
        const f = numFmt(c);
        if (f) row.getCell(i + 1).numFmt = f;
      });
    }
    // Keep the table header visible while scrolling.
    const headerRowNumber = head.number;
    ws.views = [{ state: 'frozen', ySplit: headerRowNumber }];
  }
  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out as ArrayBuffer);
}

export function buildPdf(doc: ReportDoc, landscape = true): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const pdf = new PDFDocument({
      size: 'A4',
      layout: landscape ? 'landscape' : 'portrait',
      margin: 36,
      bufferPages: true,
      info: { Title: doc.title, Author: 'TiffinBD' },
    });
    const chunks: Buffer[] = [];
    pdf.on('data', (c: Buffer) => chunks.push(c));
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', reject);

    const left = pdf.page.margins.left;
    const width = pdf.page.width - left - pdf.page.margins.right;
    const bottom = () => pdf.page.height - pdf.page.margins.bottom - 14;

    pdf.font('Helvetica-Bold').fontSize(17).fillColor(INK).text(doc.title, left, pdf.y);
    pdf.moveDown(0.2);
    pdf.font('Helvetica').fontSize(9).fillColor(MUTED);
    for (const l of doc.lines) pdf.text(l, left);
    pdf.moveDown(0.8);

    const truncate = (text: string, max: number): string => {
      if (pdf.widthOfString(text) <= max) return text;
      let end = text.length;
      while (end > 0) {
        const cand = text.slice(0, end).trimEnd() + '…';
        if (pdf.widthOfString(cand) <= max) return cand;
        end--;
      }
      return '…';
    };

    for (const t of doc.tables) {
      const total = t.columns.reduce((s, c) => s + c.width, 0);
      const widths = t.columns.map((c) => (c.width / total) * width);
      const rowH = 16;
      const drawHeader = () => {
        const y = pdf.y;
        pdf.rect(left, y, width, rowH).fill(BRAND);
        pdf.font('Helvetica-Bold').fontSize(7.5).fillColor('#ffffff');
        let x = left;
        t.columns.forEach((c, i) => {
          pdf.text(truncate(c.header, widths[i] - 8), x + 4, y + 4.5, {
            width: widths[i] - 8, align: c.align ?? 'left', lineBreak: false,
          });
          x += widths[i];
        });
        pdf.y = y + rowH;
      };
      const drawRow = (cells: Cell[], bold: boolean, stripe: boolean) => {
        const y = pdf.y;
        if (stripe) pdf.rect(left, y, width, rowH).fill('#f9fafb');
        pdf.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(7.5).fillColor(INK);
        let x = left;
        t.columns.forEach((c, i) => {
          pdf.text(truncate(show(cells[i] ?? null, c.kind), widths[i] - 8), x + 4, y + 4.5, {
            width: widths[i] - 8, align: c.align ?? 'left', lineBreak: false,
          });
          x += widths[i];
        });
        pdf.moveTo(left, y + rowH).lineTo(left + width, y + rowH).lineWidth(0.4).strokeColor(LINE).stroke();
        pdf.y = y + rowH;
      };

      if (pdf.y + 70 > bottom()) pdf.addPage();
      pdf.font('Helvetica-Bold').fontSize(11).fillColor(INK).text(t.title, left, pdf.y);
      if (t.note) pdf.font('Helvetica').fontSize(8).fillColor(MUTED).text(t.note, left);
      pdf.moveDown(0.4);
      drawHeader();
      t.rows.forEach((r, i) => {
        if (pdf.y + rowH > bottom()) {
          pdf.addPage();
          drawHeader();
        }
        drawRow(r, false, i % 2 === 1);
      });
      if (t.footer) {
        if (pdf.y + rowH > bottom()) {
          pdf.addPage();
          drawHeader();
        }
        drawRow(t.footer, true, false);
      }
      pdf.moveDown(1.2);
    }

    // Page numbers.
    const range = pdf.bufferedPageRange();
    for (let i = 0; i < range.count; i++) {
      pdf.switchToPage(range.start + i);
      // Writing in the bottom margin must not start a new page.
      pdf.page.margins.bottom = 0;
      pdf.font('Helvetica').fontSize(7.5).fillColor(MUTED).text(
        `Page ${i + 1} of ${range.count}`,
        left, pdf.page.height - 30,
        { width, align: 'right', lineBreak: false },
      );
    }
    pdf.end();
  });
}
