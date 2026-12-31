import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { createHash } from 'crypto';
import ExcelJS from 'exceljs';
import { DataSource } from 'typeorm';
import { toDhakaDateStr } from '../../common/utils/dhaka-time';
import {
  MAX_IMPORT_BYTES,
  MAX_IMPORT_ROWS,
} from '../menu-import/menu-import.parser';
import {
  type ImportUpload,
  norm,
  openSheet,
  text,
  unreadable,
} from './inventory-import.service';
import { InventoryService } from './inventory.service';
import {
  planReceive,
  type ReceiveCells,
  type ReceiveColumn,
  type ReceiveSheetRow,
} from './kitchen-receive-import.plan';
import { KitchenService } from './kitchen.service';
import { stamp } from './recipe-export.service';
import { buildXlsx } from './report-export';

const COLUMNS: { key: ReceiveColumn; header: string; also: string[] }[] = [
  { key: 'code', header: 'Code', also: ['item code'] },
  { key: 'name', header: 'Item name', also: ['name', 'item', 'raw material'] },
  { key: 'unit', header: 'Unit', also: [] },
  {
    key: 'quantity',
    header: 'Quantity to receive',
    also: ['quantity', 'qty', 'receive'],
  },
  { key: 'note', header: 'Note', also: [] },
];

const HELP = [
  'Type how much the kitchen receives in "Quantity to receive". Leave it blank for items you do not want.',
  'You can also delete the rows you do not need. Items are matched by Code, then by Item name.',
  'The quantity is in the Unit shown. If the item has a second unit (e.g. pcs and gm), you can write that unit instead.',
  '"In central" is what the central store had when this file was made. An import does not read it.',
  'Every import adds to the kitchen stock, so import a file only once.',
];

// Receives many raw materials from central at once, from an Excel file. The
// file lists every raw material, so only the quantities have to be typed.
@Injectable()
export class KitchenReceiveImportService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly inventory: InventoryService,
    private readonly kitchen: KitchenService,
  ) {}

  async template(): Promise<Buffer> {
    const items = await this.kitchen.rawOptions();
    const styled = await buildXlsx({
      title: 'Receive from central',
      lines: [`${items.length} raw material(s) · made ${stamp()}`],
      tables: [
        {
          title: 'Receive',
          columns: [
            { header: 'Code', width: 12 },
            { header: 'Item name', width: 34 },
            { header: 'Unit', width: 10 },
            { header: 'In central', width: 14, kind: 'qty' },
            { header: 'Quantity to receive', width: 20, kind: 'qty' },
            { header: 'Note', width: 30 },
          ],
          rows: items.map((i) => [
            i.code,
            i.name,
            i.unit,
            i.central,
            null,
            null,
          ]),
        },
      ],
    });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(styled as unknown as ExcelJS.Buffer);
    const ws = wb.getWorksheet('Receive')!;
    // Text, so a code or name is never turned into a number.
    ws.getColumn(1).numFmt = '@';
    ws.getColumn(2).numFmt = '@';
    // The one column to fill in.
    for (let r = 5; r < 5 + items.length; r++)
      ws.getCell(r, 5).fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFFFF7D6' },
      };
    const help = wb.addWorksheet('How to use');
    help.getColumn(1).width = 110;
    for (const line of HELP) help.addRow([line]);
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  // preview changes nothing; apply receives every row or none. `expect` is the
  // preview's `version`: nothing is saved if the plan is no longer that one.
  async run(
    file: ImportUpload | undefined,
    apply: boolean,
    opts: { version?: string; date?: string; userId?: string | null } = {},
  ) {
    const rows = await this.read(file);
    const items = await this.inventory.findAllItems();
    const plan = planReceive(rows, items);
    const version = createHash('sha256')
      .update(JSON.stringify(plan.rows.map((r) => [r.item_id, r.quantity])))
      .digest('hex');
    const changed = apply && !!opts.version && opts.version !== version;
    const applied = apply && !changed && !plan.errors.length;
    if (applied)
      await this.kitchen.receiveMany(
        plan.rows.map((r) => ({
          item_id: r.item_id,
          quantity: r.quantity,
          note: r.note || undefined,
          received_at: this.at(opts.date),
        })),
        opts.userId ?? null,
      );
    return { applied, changed, version, ...plan };
  }

  // Today = now; another day = midday, like the form on the page.
  private at(date?: string): string | undefined {
    if (!date || date === toDhakaDateStr()) return undefined;
    const when = `${date}T12:00:00.000+06:00`;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(when)))
      throw new BadRequestException('Choose a valid date.');
    if (date > toDhakaDateStr())
      throw new BadRequestException("The date can't be in the future.");
    return when;
  }

  private async read(
    file: ImportUpload | undefined,
  ): Promise<ReceiveSheetRow[]> {
    if (!file) throw new BadRequestException('Choose an Excel file to import.');
    if (file.size > MAX_IMPORT_BYTES)
      throw new BadRequestException('File is too large (max 2 MB).');
    let ws: ExcelJS.Worksheet;
    try {
      ws = await openSheet(file);
    } catch {
      throw new BadRequestException(
        'Could not read the file. Use an .xlsx or .csv file.',
      );
    }
    const cols = new Map<ReceiveColumn, number>();
    let header = 0;
    for (let r = 1; r <= Math.min(ws.rowCount, 10) && !header; r++) {
      cols.clear();
      ws.getRow(r).eachCell((cell, c) => {
        const h = norm(text(cell.value));
        const col = COLUMNS.find(
          (x) => norm(x.header) === h || x.also.includes(h),
        );
        if (col && !cols.has(col.key)) cols.set(col.key, c);
      });
      if (cols.has('quantity') && (cols.has('code') || cols.has('name')))
        header = r;
    }
    if (!header)
      throw new BadRequestException(
        'The file needs an "Item name" (or "Code") column and a "Quantity to receive" column. Use "Export items" to get the template.',
      );
    const rows: ReceiveSheetRow[] = [];
    for (let r = header + 1; r <= ws.rowCount; r++) {
      const cells: ReceiveCells = {};
      const problems: string[] = [];
      for (const [key, c] of cols) {
        const raw = ws.getRow(r).getCell(c).value;
        if (unreadable(raw))
          problems.push(
            `The ${COLUMNS.find((x) => x.key === key)?.header} cell has an Excel error or a formula with no value.`,
          );
        const v = text(raw);
        if (v) cells[key] = v;
      }
      if (Object.keys(cells).length || problems.length)
        rows.push({ row: r, cells, problems });
    }
    if (rows.length > MAX_IMPORT_ROWS)
      throw new BadRequestException(
        `Import at most ${MAX_IMPORT_ROWS} rows at a time.`,
      );
    return rows;
  }
}
