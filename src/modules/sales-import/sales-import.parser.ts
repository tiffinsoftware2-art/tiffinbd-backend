import ExcelJS from 'exceljs';
import { OrderSource, OrderType } from '../normalization/dto/unified-order.dto';
import {
  DiscountType,
  PaymentMethod,
  PaymentStatus,
} from '../orders/entities/order.entity';

// Reads the cleaned sales file (sheet "Orders", one row per old order) and
// checks every row. It never touches the database.

export const MAX_SALES_IMPORT_BYTES = 10 * 1024 * 1024;

const REQUIRED = [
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
] as const;

const ORDER_ID = /^[A-Z]{2,5}-\d{8}-\d{4}-\d{2}$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const PAYMENT_AT = /^(\d{4}-\d{2}-\d{2}) ([01]\d|2[0-3]):([0-5]\d)$/;

const SOURCES = new Set<string>(Object.values(OrderSource));
const ORDER_TYPES = new Set<string>(Object.values(OrderType));
const METHODS = new Set<string>(Object.values(PaymentMethod));

export interface ParsedSale {
  row: number;
  orderId: string;
  date: string;
  time: string;
  // The moment the order was placed. Built from Bangladesh time (+06:00).
  placedAt: Date;
  paidAt: Date;
  branch: string;
  source: OrderSource;
  orderType: OrderType;
  subTotal: number;
  discountAmount: number;
  discountType: DiscountType | null;
  discountValue: number;
  vatAmount: number;
  vatPercent: number | null;
  total: number;
  paymentStatus: PaymentStatus;
  paymentMethod: PaymentMethod | null;
  platformOrderId: string | null;
  customerName: string;
  raw: Record<string, string>;
}

export interface RowProblem {
  row: number;
  orderId: string;
  messages: string[];
}

export interface ParsedFile {
  sales: ParsedSale[];
  notImported: number; // rows marked Import = NO (cancelled / void)
  problems: RowProblem[];
}

export class SalesFileError extends Error {}

function cellText(cell: ExcelJS.Cell): string {
  const v = cell.value;
  if (v === null || v === undefined) return '';
  if (typeof v === 'object' && 'result' in v) {
    const r = v.result;
    if (r === undefined || r === null) return '';
    if (r instanceof Date) return r.toISOString();
    if (typeof r === 'object') return ''; // a formula error, e.g. #REF!
    return String(r).trim();
  }
  if (v instanceof Date) return v.toISOString();
  return cell.text.trim();
}

function amount(
  raw: string,
  label: string,
  problems: string[],
  allowBlank = true,
): number {
  if (raw === '') {
    if (!allowBlank) problems.push(`${label} is empty`);
    return 0;
  }
  const n = Number(raw.replace(/,/g, ''));
  if (!Number.isFinite(n)) {
    problems.push(`${label} is not a number: "${raw}"`);
    return 0;
  }
  if (n < 0) problems.push(`${label} is negative`);
  return Math.round(n * 100) / 100;
}

function validDate(date: string): boolean {
  const m = date.match(DATE);
  if (!m) return false;
  const d = new Date(`${date}T00:00:00Z`);
  return (
    d.getUTCFullYear() === Number(m[1]) &&
    d.getUTCMonth() + 1 === Number(m[2]) &&
    d.getUTCDate() === Number(m[3])
  );
}

// Bangladesh wall-clock date + time → the real moment, as a JS Date.
export function dhakaMoment(date: string, time: string): Date {
  return new Date(`${date}T${time}:00+06:00`);
}

export async function parseSalesFile(buffer: Buffer): Promise<ParsedFile> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  } catch {
    throw new SalesFileError(
      'Could not read this file. Save it as .xlsx and try again.',
    );
  }
  const ws = wb.getWorksheet('Orders') ?? wb.worksheets[0];
  if (!ws) throw new SalesFileError('The file has no sheets.');

  const head = new Map<string, number>();
  ws.getRow(1).eachCell((cell, col) => head.set(cellText(cell), col));
  const missing = REQUIRED.filter((h) => !head.has(h));
  if (missing.length) {
    throw new SalesFileError(
      `This is not a cleaned sales file. Missing columns: ${missing.join(', ')}.`,
    );
  }

  const sales: ParsedSale[] = [];
  const problems: RowProblem[] = [];
  const seenIds = new Map<string, number>();
  let notImported = 0;

  for (let r = 2; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const raw: Record<string, string> = {};
    for (const [h, col] of head) if (h) raw[h] = cellText(row.getCell(col));
    if (Object.values(raw).every((v) => v === '')) continue;

    const orderId = raw['Order ID'];
    const msgs: string[] = [];
    const importFlag = raw['Import'].toUpperCase();
    if (importFlag === 'NO') {
      notImported++;
      continue;
    }
    if (importFlag !== 'YES')
      msgs.push(`Import must be YES or NO, found "${raw['Import']}"`);

    if (!ORDER_ID.test(orderId))
      msgs.push(
        `Order ID "${orderId}" is not in the form ABC-YYYYMMDD-HHMM-NN`,
      );
    const earlier = seenIds.get(orderId);
    if (orderId && earlier)
      msgs.push(`Order ID is also used on row ${earlier}`);
    else if (orderId) seenIds.set(orderId, r);

    const date = raw['Date'];
    const time = raw['Time'];
    if (!validDate(date))
      msgs.push(`Date "${date}" is not a real date in the form YYYY-MM-DD`);
    if (!TIME.test(time))
      msgs.push(`Time "${time}" is not in the form HH:MM (24-hour)`);

    const source = raw['Platform'];
    if (!SOURCES.has(source)) msgs.push(`Unknown platform "${source}"`);
    const orderType = raw['Order Type'];
    if (!ORDER_TYPES.has(orderType))
      msgs.push(`Unknown order type "${orderType}"`);
    if (raw['Status'].toUpperCase() !== 'COMPLETED') {
      msgs.push(
        `Status is "${raw['Status']}": only COMPLETED orders can be imported (mark others Import = NO)`,
      );
    }

    const subTotal = amount(raw['Sub Total'], 'Sub Total', msgs, false);
    const discountAmount = amount(
      raw['Discount Amount'],
      'Discount Amount',
      msgs,
    );
    const vatAmount = amount(raw['VAT Amount'], 'VAT Amount', msgs);
    const serviceCharge = amount(raw['Service Charge'], 'Service Charge', msgs);
    const total = amount(raw['Total'], 'Total', msgs, false);
    if (serviceCharge !== 0)
      msgs.push('Service Charge must be 0: TiffinBD has no service charge');
    if (
      Math.abs(subTotal - discountAmount + vatAmount + serviceCharge - total) >
      1
    ) {
      msgs.push(
        `Total ${total} does not equal Sub Total − Discount + VAT (${(subTotal - discountAmount + vatAmount).toFixed(2)})`,
      );
    }

    let discountType: DiscountType | null = null;
    let discountValue = 0;
    const dType = raw['Discount Type'].toUpperCase();
    if (dType === 'PERCENTAGE') {
      discountType = DiscountType.PERCENTAGE;
      discountValue = amount(
        raw['Discount Percent'],
        'Discount Percent',
        msgs,
        false,
      );
    } else if (dType === 'FIXED') {
      discountType = DiscountType.FIXED;
      discountValue = discountAmount;
    } else if (dType !== 'NONE' && dType !== '') {
      msgs.push(
        `Discount Type must be PERCENTAGE, FIXED or NONE, found "${raw['Discount Type']}"`,
      );
    }
    const vatPercent =
      raw['VAT Percent'] === ''
        ? null
        : amount(raw['VAT Percent'], 'VAT Percent', msgs);

    const payStatus = raw['Payment Status'].toUpperCase();
    const method = raw['Payment Method'].toUpperCase();
    let paymentStatus = PaymentStatus.PAID;
    let paymentMethod: PaymentMethod | null = null;
    if (payStatus === 'DUE') {
      paymentStatus = PaymentStatus.DUE;
      if (method) msgs.push('A Due order cannot have a Payment Method');
    } else if (payStatus === 'PAID') {
      if (method && !METHODS.has(method))
        msgs.push(`Unknown payment method "${raw['Payment Method']}"`);
      paymentMethod = method ? (method as PaymentMethod) : null;
    } else {
      msgs.push(
        `Payment Status must be PAID or DUE, found "${raw['Payment Status']}"`,
      );
    }

    const placedAt = msgs.length ? new Date(NaN) : dhakaMoment(date, time);
    let paidAt = placedAt;
    const pa = (raw['Payment At'] ?? '').match(PAYMENT_AT);
    if (pa && !msgs.length) {
      const d = dhakaMoment(pa[1], `${pa[2]}:${pa[3]}`);
      if (d >= placedAt) paidAt = d;
    }

    if (msgs.length) {
      problems.push({ row: r, orderId, messages: msgs });
      continue;
    }
    sales.push({
      row: r,
      orderId,
      date,
      time,
      placedAt,
      paidAt,
      branch: raw['Branch'],
      source: source as OrderSource,
      orderType: orderType as OrderType,
      subTotal,
      discountAmount,
      discountType,
      discountValue,
      vatAmount,
      vatPercent,
      total,
      paymentStatus,
      paymentMethod,
      platformOrderId: raw['Platform Order ID'] || null,
      customerName: raw['Customer Name'],
      raw,
    });
  }
  return { sales, notImported, problems };
}
