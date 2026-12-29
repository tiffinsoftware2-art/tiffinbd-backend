import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { JwtPayload } from '../auth/auth.service';
import { InventoryItem } from './entities/inventory-item.entity';
import { InventoryService } from './inventory.service';
import { StockReportService } from './stock-report.service';
import { buildPdf, buildXlsx, type ReportDoc } from './report-export';

export type ExportFormat = 'pdf' | 'xlsx';

export interface ExportFile {
  buffer: Buffer;
  filename: string;
  contentType: string;
}

const dayFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Dhaka',
  day: '2-digit',
  month: 'short',
  year: 'numeric',
});
const dayText = (d: Date | string) => dayFmt.format(new Date(d));
const ymd = (d: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(d);
const money = (n: number) => Math.round(n * 100) / 100;

@Injectable()
export class InventoryExportService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly inventory: InventoryService,
    private readonly report: StockReportService,
  ) {}

  private async finish(
    doc: ReportDoc,
    format: ExportFormat,
    base: string,
    landscape = true,
  ): Promise<ExportFile> {
    if (format === 'pdf')
      return {
        buffer: await buildPdf(doc, landscape),
        filename: `${base}.pdf`,
        contentType: 'application/pdf',
      };
    return {
      buffer: await buildXlsx(doc),
      filename: `${base}.xlsx`,
      contentType:
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
  }

  // ── Stock Report ─────────────────────────────────────────────────────────

  async stockReport(
    user: JwtPayload,
    opts: { from: Date; to: Date; branchId?: string; format: ExportFormat },
  ): Promise<ExportFile> {
    const r = await this.report.report(user, opts);
    const m = r.money;
    const scope = r.branch_name ? `Outlet: ${r.branch_name}` : 'Whole business (central + kitchen + all outlets)';
    const period = `${dayText(r.from)} to ${dayText(r.to)}`;

    const story: [string, number][] = [
      ['Stock at start', m.opening],
      ['Bought', m.bought],
      ['Received from central / kitchen', m.received],
      ['Sent to outlets', m.sent],
      ['Sold (orders)', m.sold],
      ['Used', m.used],
      ['Corrections', m.corrections],
      ['Made in kitchen', m.made],
      ['Used by kitchen', m.kitchen_used],
      ['Moved in from other outlets', m.moved_in],
      ['Moved out to other outlets', m.moved_out],
      ['Stock now (closing)', m.closing],
      ['  of which central store + kitchen', m.closing_central + m.closing_kitchen],
      ['  of which outlets', m.closing_outlets],
      ['Total paid for purchases', m.paid],
    ];

    const doc: ReportDoc = {
      title: 'Stock Report',
      lines: [`Period: ${period}`, `Scope: ${scope}`, `Money = quantity × the price each batch was bought at (oldest stock first). All amounts in BDT.`, `Made on ${dayText(new Date())}`],
      tables: [
        {
          title: 'Summary',
          note: 'Stock at start + what came in − what went out ± corrections = stock now.',
          columns: [
            { header: 'Line', width: 40 },
            { header: 'Amount (BDT)', width: 20, align: 'right', kind: 'money' },
          ],
          rows: story.map(([a, b]) => [a, money(b)]),
        },
        {
          title: 'By outlet',
          columns: [
            { header: 'Outlet', width: 22 },
            { header: 'Stock at start', width: 14, align: 'right', kind: 'money' },
            { header: 'Received', width: 12, align: 'right', kind: 'money' },
            { header: 'Bought', width: 12, align: 'right', kind: 'money' },
            { header: 'Sold', width: 12, align: 'right', kind: 'money' },
            { header: 'Used', width: 12, align: 'right', kind: 'money' },
            { header: 'Corrections', width: 12, align: 'right', kind: 'money' },
            { header: 'Moved in', width: 11, align: 'right', kind: 'money' },
            { header: 'Moved out', width: 11, align: 'right', kind: 'money' },
            { header: 'Stock now', width: 13, align: 'right', kind: 'money' },
          ],
          rows: r.outlets.map((o) => [
            o.branch_name, money(o.opening_value), money(o.received), money(o.bought),
            money(o.sold), money(o.used), money(o.corrections), money(o.moved_in),
            money(o.moved_out), money(o.closing_value),
          ]),
        },
        {
          title: 'By item',
          note: 'Quantities in each item’s own unit; value in BDT.',
          columns: [
            { header: 'Item', width: 22 },
            { header: 'Unit', width: 6 },
            { header: 'Start', width: 9, align: 'right', kind: 'qty' },
            { header: 'Bought', width: 9, align: 'right', kind: 'qty' },
            { header: 'Received', width: 9, align: 'right', kind: 'qty' },
            { header: 'Sent', width: 9, align: 'right', kind: 'qty' },
            { header: 'Sold', width: 9, align: 'right', kind: 'qty' },
            { header: 'Used', width: 9, align: 'right', kind: 'qty' },
            { header: 'Corrections', width: 9, align: 'right', kind: 'qty' },
            { header: 'Made', width: 9, align: 'right', kind: 'qty' },
            { header: 'Kitchen used', width: 9, align: 'right', kind: 'qty' },
            { header: 'Now', width: 9, align: 'right', kind: 'qty' },
            { header: 'Value now', width: 12, align: 'right', kind: 'money' },
          ],
          rows: r.items.map((i) => [
            i.item_name, i.unit, i.opening, i.bought, i.received, i.sent, i.sold,
            i.used, i.corrections, i.made, i.kitchen_used, i.closing, money(i.closing_value),
          ]),
        },
      ],
    };
    return this.finish(
      doc,
      opts.format,
      `stock-report_${ymd(opts.from)}_to_${ymd(opts.to)}`,
    );
  }

  // ── Item list ────────────────────────────────────────────────────────────

  // Every item with what is in stock now and what it is worth.
  async itemStock(): Promise<ReportDoc> {
    const items = await this.inventory.findAllItems();
    const total = money(items.reduce((s, i) => s + i.worth, 0));
    return {
      title: 'Inventory',
      lines: [
        `${items.length} item${items.length === 1 ? '' : 's'} · stock worth ${total.toLocaleString('en-IN', { minimumFractionDigits: 2 })} BDT`,
        `Stock as it was on ${dayText(new Date())}`,
      ],
      tables: [
        {
          title: 'Stock',
          note: 'Quantities in each item’s own unit; value in BDT.',
          columns: [
            { header: 'Code', width: 10 },
            { header: 'Item', width: 26 },
            { header: 'Category', width: 16 },
            { header: 'Unit', width: 7 },
            { header: 'Central', width: 11, align: 'right', kind: 'qty' },
            { header: 'Kitchen', width: 11, align: 'right', kind: 'qty' },
            { header: 'Outlets', width: 11, align: 'right', kind: 'qty' },
            { header: 'Total', width: 11, align: 'right', kind: 'qty' },
            { header: 'Value (BDT)', width: 13, align: 'right', kind: 'money' },
            { header: 'Active', width: 7 },
          ],
          rows: items.map((i) => [
            i.code,
            i.name,
            i.category ?? 'Uncategorised',
            i.unit,
            i.stock,
            i.in_kitchen,
            i.in_branches,
            i.total_available,
            money(i.worth),
            i.is_active ? 'yes' : 'no',
          ]),
          footer: ['Total', '', '', '', null, null, null, null, total, ''],
        },
      ],
    };
  }

  // ── Purchases ────────────────────────────────────────────────────────────

  async purchases(opts: {
    format: ExportFormat;
    from?: Date;
    to?: Date;
    itemId?: string;
    categoryId?: string;
    // 'central' = the central store only; a branch id = that outlet only.
    boughtBy?: string;
    invoice?: string;
  }): Promise<ExportFile> {
    const [rows, items] = await Promise.all([
      this.inventory.findPurchases({
        itemId: opts.itemId,
        invoice: opts.invoice,
        from: opts.from,
        to: opts.to,
        includeOutlets: true,
        limit: 20000,
        maxLimit: 20000,
      }),
      this.ds.getRepository(InventoryItem).find({ relations: { category: true } }),
    ]);
    const catOf = new Map(items.map((i) => [i.id, i]));
    let list = rows;
    if (opts.categoryId)
      list = list.filter((p) =>
        opts.categoryId === 'none'
          ? !catOf.get(p.item_id)?.category_id
          : catOf.get(p.item_id)?.category_id === opts.categoryId,
      );
    if (opts.boughtBy === 'central')
      list = list.filter((p) => !p.bought_by_branch_id);
    else if (opts.boughtBy)
      list = list.filter((p) => p.bought_by_branch_id === opts.boughtBy);
    if (list.length === 0)
      throw new BadRequestException('No purchases match these filters.');

    const total = list.reduce((s, p) => s + p.total_price, 0);
    const period =
      opts.from || opts.to
        ? `${opts.from ? dayText(opts.from) : 'the beginning'} to ${opts.to ? dayText(opts.to) : 'today'}`
        : 'All time';
    const doc: ReportDoc = {
      title: 'Purchases',
      lines: [
        `Period: ${period}`,
        `${list.length} purchase${list.length === 1 ? '' : 's'} · total ${money(total).toLocaleString('en-IN', { minimumFractionDigits: 2 })} BDT`,
        `Made on ${dayText(new Date())}`,
      ],
      tables: [
        {
          title: 'Purchases',
          columns: [
            { header: 'Date', width: 11 },
            { header: 'Invoice no.', width: 12 },
            { header: 'Item', width: 22 },
            { header: 'Category', width: 16 },
            { header: 'Bought by', width: 14 },
            { header: 'Quantity', width: 10, align: 'right', kind: 'qty' },
            { header: 'Unit', width: 6 },
            { header: 'Price per unit', width: 11, align: 'right', kind: 'money' },
            { header: 'Total (BDT)', width: 13, align: 'right', kind: 'money' },
            { header: 'Note', width: 20 },
          ],
          rows: list.map((p) => [
            dayText(p.purchased_at),
            p.invoice_no,
            p.item_name,
            catOf.get(p.item_id)?.category?.name ?? '',
            p.bought_by || 'Central',
            p.quantity,
            p.unit,
            p.quantity > 0 ? money(p.total_price / p.quantity) : null,
            money(p.total_price),
            p.note ?? '',
          ]),
          footer: ['Total', '', '', '', '', null, '', null, money(total), ''],
        },
      ],
    };
    return this.finish(
      doc,
      opts.format,
      `purchases_${opts.from ? ymd(opts.from) : 'all'}_to_${opts.to ? ymd(opts.to) : ymd(new Date())}`,
    );
  }
}
