import ExcelJS from 'exceljs';
import { parseSalesFile, SalesFileError } from './sales-import.parser';

const HEAD = [
  'Order ID',
  'Date',
  'Time',
  'Branch',
  'Platform',
  'Order Type',
  'Status',
  'Import',
  'Sub Total',
  'Discount Amount',
  'Discount Type',
  'Discount Percent',
  'VAT Amount',
  'VAT Percent',
  'Service Charge',
  'Total',
  'Payment Status',
  'Payment Method',
  'Platform Order ID',
  'Customer Name',
  'Payment At',
];

type Row = Partial<Record<(typeof HEAD)[number], string | number>>;

const base: Row = {
  'Order ID': 'BSH-20261123-1421-01',
  Date: '2026-11-23',
  Time: '14:21',
  Branch: 'Bashundhara',
  Platform: 'PHYSICAL_STORE',
  'Order Type': 'DINE_IN',
  Status: 'COMPLETED',
  Import: 'YES',
  'Sub Total': 99,
  'Discount Amount': 53.46,
  'Discount Type': 'PERCENTAGE',
  'Discount Percent': 54,
  'VAT Amount': 4.95,
  'VAT Percent': 5,
  'Service Charge': 0,
  Total: 50,
  'Payment Status': 'DUE',
  'Payment Method': '',
  'Platform Order ID': '',
  'Customer Name': 'Nabil',
  'Payment At': '2026-11-23 14:22',
};

async function file(rows: Row[], head: string[] = HEAD): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Orders');
  ws.addRow(head);
  for (const r of rows) ws.addRow(head.map((h) => r[h] ?? ''));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe('parseSalesFile', () => {
  it('reads a valid row, converting Bangladesh time to the real moment', async () => {
    const r = await parseSalesFile(await file([base]));
    expect(r.problems).toEqual([]);
    expect(r.sales).toHaveLength(1);
    const s = r.sales[0];
    expect(s.placedAt.toISOString()).toBe('2026-11-23T08:21:00.000Z');
    expect(s.paidAt.toISOString()).toBe('2026-11-23T08:22:00.000Z');
    expect(s.discountType).toBe('percentage');
    expect(s.discountValue).toBe(54);
    expect(s.paymentStatus).toBe('DUE');
    expect(s.paymentMethod).toBeNull();
  });

  it('leaves out rows marked Import = NO', async () => {
    const r = await parseSalesFile(
      await file([
        base,
        {
          ...base,
          'Order ID': 'BSH-20261123-1421-02',
          Import: 'NO',
          Status: 'CANCELLED',
        },
      ]),
    );
    expect(r.sales).toHaveLength(1);
    expect(r.notImported).toBe(1);
  });

  it('flags totals that do not add up, unknown values and repeated IDs', async () => {
    const r = await parseSalesFile(
      await file([
        base,
        { ...base, Total: 70 },
        { ...base, 'Order ID': 'BSH-20261123-1421-03', Platform: 'CHILLY' },
        {
          ...base,
          'Order ID': 'BSH-20261123-1421-04',
          'Payment Status': 'PAID',
          'Payment Method': 'CHEQUE',
        },
      ]),
    );
    expect(r.sales).toHaveLength(1);
    const text = r.problems.map((p) => p.messages.join(' ')).join(' | ');
    expect(text).toMatch(/also used on row 2/);
    expect(text).toMatch(/does not equal/);
    expect(text).toMatch(/Unknown platform "CHILLY"/);
    expect(text).toMatch(/Unknown payment method "CHEQUE"/);
  });

  it('refuses a file without the cleaned columns', async () => {
    await expect(
      parseSalesFile(await file([base], ['Created At', 'Total'])),
    ).rejects.toBeInstanceOf(SalesFileError);
  });
});
