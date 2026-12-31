import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { createHash } from 'crypto';
import ExcelJS from 'exceljs';
import { Readable } from 'stream';
import { DataSource, EntityManager } from 'typeorm';
import { CoreItemIngredient } from '../core-items/entities/core-item-ingredient.entity';
import {
  MAX_IMPORT_BYTES,
  MAX_IMPORT_ROWS,
  readWorkbook,
} from '../menu-import/menu-import.parser';
import { BranchStockMovement } from './entities/branch-stock-movement.entity';
import { BranchTransfer } from './entities/branch-transfer.entity';
import { InventoryCategory } from './entities/inventory-category.entity';
import { InventoryItem } from './entities/inventory-item.entity';
import { InventoryPurchase } from './entities/inventory-purchase.entity';
import { InventoryTransfer } from './entities/inventory-transfer.entity';
import { InventoryUnit } from './entities/inventory-unit.entity';
import {
  KitchenReceipt,
  KitchenRecipeLine,
  KitchenStock,
} from './entities/kitchen.entities';
import { StockResetLine } from './entities/stock-reset.entities';
import {
  ExistingItem,
  ImportColumn,
  ImportPlan,
  PlannedRow,
  planImport,
  Ref,
  SheetRow,
} from './inventory-import.plan';
import { InventoryExportService } from './inventory-export.service';
import { InventoryService } from './inventory.service';
import { stamp } from './recipe-export.service';
import { buildPdf, buildXlsx, Col } from './report-export';

export interface ImportUpload {
  buffer: Buffer;
  size: number;
  originalname: string;
}

// The columns of the file, in order. `also` are other headers accepted.
const COLUMNS: {
  key: ImportColumn;
  header: string;
  width: number;
  also?: string[];
}[] = [
  { key: 'code', header: 'Code', width: 12, also: ['item code'] },
  { key: 'name', header: 'Item name', width: 34, also: ['name', 'item'] },
  { key: 'category', header: 'Category', width: 18 },
  { key: 'unit', header: 'Unit', width: 10 },
  { key: 'alt_unit', header: 'Second unit', width: 13 },
  { key: 'alt_per_base', header: 'Second units per unit', width: 22 },
  {
    key: 'default_quantity',
    header: 'Default qty',
    width: 13,
    also: ['default quantity'],
  },
  { key: 'default_price', header: 'Default price', width: 14, also: ['price'] },
  { key: 'reorder_level', header: 'Reorder level', width: 14, also: ['rol'] },
  {
    key: 'reorder_quantity',
    header: 'Reorder qty',
    width: 13,
    also: ['roq', 'reorder quantity'],
  },
  { key: 'is_active', header: 'Active', width: 9 },
];

const NUMBERS: Partial<Record<ImportColumn, Col['kind']>> = {
  default_quantity: 'qty',
  default_price: 'money',
  reorder_level: 'qty',
  reorder_quantity: 'qty',
};

const HELP = [
  'One row per item on the Items sheet. New items need a name, a category and a unit.',
  'Items already in the system are matched by Code, then by Item name. A blank cell leaves that value as it is.',
  'Leave Code blank to get the next automatic code.',
  'A category or unit that does not exist yet is added.',
  'Second unit (optional): "Second units per unit" says how many make one unit, e.g. unit pcs, second unit gm, 57. Write "none" to remove it.',
  'Default price is the price for the default quantity (e.g. 350 for 1000 gm).',
  'Active: yes or no.',
  'This imports the item list only. It does not add any stock: record that under Purchases.',
  'Deleting a row does not delete the item.',
  'The "Current stock" sheet is for reading only: an import takes nothing from it.',
];

export const text = (v: ExcelJS.CellValue): string => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') {
    if (v instanceof Date) return v.toISOString();
    const o = v as unknown as Record<string, unknown>;
    if (Array.isArray(o.richText))
      return (o.richText as { text: string }[]).map((t) => t.text).join('');
    if ('result' in o) return text(o.result as ExcelJS.CellValue);
    return typeof o.text === 'string' ? o.text : '';
  }
  return String(v).trim();
};
export const norm = (s: string) =>
  s
    .replace(/^\uFEFF/, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
const numOrNull = (v: unknown) =>
  v === null || v === undefined ? null : Number(v);

// An Excel error value, or a formula without a usable result.
export const unreadable = (v: ExcelJS.CellValue): boolean => {
  if (!v || typeof v !== 'object' || v instanceof Date) return false;
  const o = v as unknown as Record<string, unknown>;
  if ('error' in o) return true;
  if (!('formula' in o) && !('sharedFormula' in o)) return false;
  return (
    o.result === undefined ||
    o.result === null ||
    (typeof o.result === 'object' && 'error' in o.result)
  );
};

// CSV cells are kept as the text in the file: the usual reader would turn the
// code 0012 into the number 12.
export async function openSheet(
  file: ImportUpload,
): Promise<ExcelJS.Worksheet> {
  if (!/\.csv$/i.test(file.originalname))
    return readWorkbook(file.buffer, file.originalname);
  const wb = new ExcelJS.Workbook();
  const ws = await wb.csv.read(Readable.from(file.buffer), {
    map: (v: string) => (v === '' ? null : v),
  });
  if (!ws.rowCount) throw new Error('The file has no data');
  return ws;
}

// Imports the inventory item list from Excel. See inventory-import.plan.ts for
// the rules. preview changes nothing; apply saves everything or nothing.
@Injectable()
export class InventoryImportService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly inventory: InventoryService,
    private readonly exporter: InventoryExportService,
  ) {}

  // The item list with current stock, for printing.
  async pdf(): Promise<Buffer> {
    return buildPdf(await this.exporter.itemStock());
  }

  // The Excel export: the current items in the import layout, to edit and
  // import again (with no items yet it is an empty template), and a second
  // sheet showing current stock, which an import ignores.
  async template(): Promise<Buffer> {
    const items = await this.ds.getRepository(InventoryItem).find({
      where: { kind: 'RAW' },
      relations: { unit: true, alt_unit: true, category: true },
      order: { name: 'ASC' },
    });
    const [stock] = (await this.exporter.itemStock()).tables;
    // The same look as the recipe exports: title, date, coloured headings.
    const styled = await buildXlsx({
      title: 'Inventory items',
      lines: [`${items.length} item(s) · exported ${stamp()}`],
      tables: [
        {
          title: 'Items',
          columns: COLUMNS.map((c) => ({
            header: c.header,
            width: c.width,
            kind: NUMBERS[c.key],
          })),
          rows: items.map((i) => [
            i.code,
            i.name,
            i.category?.name ?? '',
            i.unit?.name ?? '',
            i.alt_unit?.name ?? '',
            numOrNull(i.alt_per_base),
            numOrNull(i.default_quantity),
            numOrNull(i.default_price),
            numOrNull(i.reorder_level),
            numOrNull(i.reorder_quantity),
            i.is_active ? 'yes' : 'no',
          ]),
        },
        { ...stock, title: 'Current stock', note: undefined },
      ],
    });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(styled as unknown as ExcelJS.Buffer);
    // Text, so codes and names typed below are never turned into numbers.
    const ws = wb.getWorksheet('Items');
    if (ws) {
      ws.getColumn(1).numFmt = '@';
      ws.getColumn(2).numFmt = '@';
    }
    // The stock sheet also lists kitchen products, so it has its own count.
    const current = wb.getWorksheet('Current stock');
    if (current)
      current.getCell('A2').value =
        `${stock.rows.length} item(s) · exported ${stamp()}`;
    const help = wb.addWorksheet('How to use');
    help.getColumn(1).width = 110;
    for (const line of HELP) help.addRow([line]);
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  // `expect` is the preview's `version`: apply saves nothing if the plan is no
  // longer the one that was shown.
  async run(file: ImportUpload | undefined, apply: boolean, expect?: string) {
    const rows = await this.read(file);
    let plan: ImportPlan;
    let applied = false;
    let changed = false;
    const version = (p: ImportPlan) =>
      createHash('sha256').update(JSON.stringify(p)).digest('hex');
    if (!apply) plan = await this.plan(this.ds.manager, rows);
    else {
      try {
        plan = await this.ds.transaction(async (m) => {
          const p = await this.plan(m, rows);
          changed = !!expect && version(p) !== expect;
          if (!changed && p.errors.length === 0) {
            await this.save(m, p);
            applied = true;
          }
          return p;
        });
      } catch (e) {
        if ((e as { code?: string }).code === 'ER_DUP_ENTRY')
          throw new ConflictException(
            'Two items would end up with the same name or code (or someone else added one just now). Nothing was saved.',
          );
        throw e;
      }
    }
    const count = (a: PlannedRow['action']) =>
      plan.rows.filter((r) => r.action === a).length;
    return {
      applied,
      changed,
      version: version(plan),
      summary: {
        create: count('create'),
        update: count('update'),
        unchanged: count('unchanged'),
        errors: plan.errors.length,
      },
      newCategories: plan.newCategories,
      newUnits: plan.newUnits,
      rows: plan.rows.map((r) => ({
        row: r.row,
        code: r.code,
        name: r.name,
        action: r.action,
        note: r.note,
      })),
      errors: plan.errors,
    };
  }

  private async read(file: ImportUpload | undefined): Promise<SheetRow[]> {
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

    // The header row: the first of the top rows that has an item name column.
    const cols = new Map<ImportColumn, number>();
    let header = 0;
    for (let r = 1; r <= Math.min(ws.rowCount, 10) && !header; r++) {
      const found = new Map<ImportColumn, number>();
      ws.getRow(r).eachCell((cell, c) => {
        const h = norm(text(cell.value));
        const col = COLUMNS.find(
          (x) => norm(x.header) === h || x.also?.includes(h),
        );
        if (col && !found.has(col.key)) found.set(col.key, c);
      });
      if (found.has('name')) {
        header = r;
        found.forEach((v, k) => cols.set(k, v));
      }
    }
    if (!header)
      throw new BadRequestException(
        'The file needs an "Item name" column. Use "Download Excel" as the template.',
      );

    const rows: SheetRow[] = [];
    for (let r = header + 1; r <= ws.rowCount; r++) {
      const cells: SheetRow['cells'] = {};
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
    if (rows.length === 0)
      throw new BadRequestException('The file has no items under the header.');
    if (rows.length > MAX_IMPORT_ROWS)
      throw new BadRequestException(
        `Import at most ${MAX_IMPORT_ROWS} items at a time.`,
      );
    return rows;
  }

  private async plan(m: EntityManager, rows: SheetRow[]): Promise<ImportPlan> {
    const items = await m.getRepository(InventoryItem).find();
    const categories = await m.getRepository(InventoryCategory).find();
    const units = await m.getRepository(InventoryUnit).find();
    const existing: ExistingItem[] = items.map((i) => ({
      ...i,
      alt_per_base: numOrNull(i.alt_per_base),
      default_quantity: numOrNull(i.default_quantity),
      default_price: Number(i.default_price),
      reorder_level: numOrNull(i.reorder_level),
      reorder_quantity: numOrNull(i.reorder_quantity),
    }));
    return planImport(
      rows,
      existing,
      categories,
      units,
      await this.unitLocked(m),
    );
  }

  // Items that have been bought, moved, made or used, or are in a recipe: their
  // recorded quantities are in their unit, so it must stay.
  private async unitLocked(m: EntityManager): Promise<Set<string>> {
    const locked = new Set<string>();
    for (const [entity, column] of [
      [InventoryPurchase, 'item_id'],
      [InventoryTransfer, 'item_id'],
      [BranchStockMovement, 'item_id'],
      [BranchTransfer, 'item_id'],
      [KitchenReceipt, 'item_id'],
      [KitchenStock, 'item_id'],
      [StockResetLine, 'item_id'],
      [CoreItemIngredient, 'item_id'],
      [KitchenRecipeLine, 'raw_item_id'],
    ] as const) {
      const found: { id: string }[] = await m
        .getRepository(entity)
        .createQueryBuilder('x')
        .select(`DISTINCT x.${column}`, 'id')
        .getRawMany();
      for (const f of found) locked.add(f.id);
    }
    return locked;
  }

  private async save(m: EntityManager, plan: ImportPlan): Promise<void> {
    const categoryRepo = m.getRepository(InventoryCategory);
    const unitRepo = m.getRepository(InventoryUnit);
    const itemRepo = m.getRepository(InventoryItem);
    const newCategory = new Map<string, string>();
    for (const name of plan.newCategories)
      newCategory.set(
        name,
        (await categoryRepo.save(categoryRepo.create({ name }))).id,
      );
    const newUnit = new Map<string, string>();
    for (const u of plan.newUnits)
      newUnit.set(u.name, (await unitRepo.save(unitRepo.create(u))).id);
    const idOf = (ref: Ref, added: Map<string, string>) =>
      'id' in ref ? ref.id : (added.get(ref.add) as string);

    const columns = (r: PlannedRow): Partial<InventoryItem> => {
      const { category, unit, alt_unit, ...rest } = r.values;
      const out: Partial<InventoryItem> = {};
      // Only what the row gives: everything else stays as it is.
      for (const [k, v] of Object.entries(rest))
        if (v !== undefined) Object.assign(out, { [k]: v });
      if (category) out.category_id = idOf(category, newCategory);
      if (unit) out.unit_id = idOf(unit, newUnit);
      if (alt_unit !== undefined)
        out.alt_unit_id = alt_unit ? idOf(alt_unit, newUnit) : null;
      return out;
    };

    for (const r of plan.rows)
      if (r.action === 'update' && r.id)
        await itemRepo.update(r.id, columns(r));

    // Automatic codes continue after the highest, skipping codes in the file.
    const creates = plan.rows.filter((r) => r.action === 'create');
    const taken = new Set(creates.map((r) => r.values.code).filter(Boolean));
    let next = Number((await this.inventory.nextItemCode(m)).slice(2));
    for (const r of creates) {
      let code = r.values.code;
      while (!code) {
        const candidate = `T-${String(next++).padStart(4, '0')}`;
        if (!taken.has(candidate)) code = candidate;
      }
      await itemRepo.save(itemRepo.create({ ...columns(r), code }));
    }
  }
}
