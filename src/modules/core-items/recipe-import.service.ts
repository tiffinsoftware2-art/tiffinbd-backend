import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import ExcelJS from 'exceljs';
import { DataSource } from 'typeorm';
import { InventoryService } from '../inventory/inventory.service';
import { KitchenService } from '../inventory/kitchen.service';
import {
  MAX_IMPORT_BYTES,
  readWorkbook,
} from '../menu-import/menu-import.parser';
import { CoreItemsService } from './core-items.service';
import { MenuComponentsService } from './menu-components.service';
import { arrivedItemIds } from './recipe-ready.util';

// Imports recipes from the same Excel layout the recipe export makes (see
// RecipeExportService). A preview changes nothing; apply saves only when every
// row is fine. Recipes in the file replace the saved recipe of the same core
// item / final product / menu item; anything not in the file is left alone.

export type RecipeImportKind = 'core-items' | 'kitchen' | 'menu' | 'platform';

export interface ImportUpload {
  buffer: Buffer;
  size: number;
  originalname: string;
}

export interface ImportGroup {
  name: string;
  action: 'create' | 'update' | 'unchanged' | 'error';
  lines: number;
  note?: string;
}

export interface ImportResult {
  kind: RecipeImportKind;
  applied: boolean;
  summary: {
    create: number;
    update: number;
    unchanged: number;
    errors: number;
  };
  groups: ImportGroup[];
  errors: { row: number; message: string }[];
}

type Line = { item_id: string; quantity: number };

const clean = (s: string) => s.trim().replace(/\s+/g, ' ');
const key = (s: string) => clean(s).toLowerCase();
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));

// Text of any Excel cell (numbers, rich text, formulas, hyperlinks).
function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') {
    if (v instanceof Date) return v.toISOString();
    const o = v as unknown as Record<string, unknown>;
    if (Array.isArray(o.richText))
      return (o.richText as { text: string }[]).map((t) => t.text).join('');
    if ('result' in o) return cellText(o.result as ExcelJS.CellValue);
    if (typeof o.text === 'string') return o.text;
    return '';
  }
  return String(v);
}

// Which header names each kind needs (lower case), and which mark the header row.
const HEADERS: Record<RecipeImportKind, { must: string[] }> = {
  'core-items': { must: ['core item', 'ingredient', 'quantity'] },
  kitchen: { must: ['final product', 'raw material', 'per batch'] },
  menu: { must: ['menu item', 'core item', 'quantity'] },
  platform: { must: ['platform', 'menu item', 'core item', 'quantity'] },
};

interface Sheet {
  // Column index (1-based) per header; repeated headers ("unit") keep all.
  cols: Map<string, number[]>;
  rows: { n: number; get: (h: string, nth?: number) => string }[];
}

const sameRecipe = (a: Line[], b: Line[]) =>
  a.length === b.length &&
  a.every((l) =>
    b.some((x) => x.item_id === l.item_id && r3(x.quantity) === r3(l.quantity)),
  );

@Injectable()
export class RecipeImportService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly coreItems: CoreItemsService,
    private readonly kitchen: KitchenService,
    private readonly inventory: InventoryService,
    private readonly menus: MenuComponentsService,
  ) {}

  async run(
    kind: RecipeImportKind,
    file: ImportUpload | undefined,
    apply: boolean,
  ): Promise<ImportResult> {
    if (!file) throw new BadRequestException('Choose an Excel file to import.');
    if (file.size > MAX_IMPORT_BYTES)
      throw new BadRequestException('File is too large (max 2 MB).');
    let ws: ExcelJS.Worksheet;
    try {
      ws = await readWorkbook(file.buffer, file.originalname);
    } catch {
      throw new BadRequestException(
        'Could not read the file. Use the Excel file from "Export recipes".',
      );
    }
    const sheet = this.readSheet(ws, kind);
    const plan =
      kind === 'core-items'
        ? await this.planCoreItems(sheet)
        : kind === 'kitchen'
          ? await this.planKitchen(sheet)
          : await this.planMenu(sheet, kind);

    const result: ImportResult = {
      kind,
      applied: false,
      summary: {
        create: plan.groups.filter((g) => g.action === 'create').length,
        update: plan.groups.filter((g) => g.action === 'update').length,
        unchanged: plan.groups.filter((g) => g.action === 'unchanged').length,
        errors: plan.errors.length,
      },
      groups: plan.groups,
      errors: plan.errors.sort((a, b) => a.row - b.row),
    };
    if (!apply || plan.errors.length > 0) return result;
    for (const step of plan.steps) await step();
    result.applied = true;
    return result;
  }

  // ── Reading ─────────────────────────────────────────────────────────────

  private readSheet(ws: ExcelJS.Worksheet, kind: RecipeImportKind): Sheet {
    const need = HEADERS[kind].must;
    let headerRow = 0;
    const cols = new Map<string, number[]>();
    for (let r = 1; r <= Math.min(ws.rowCount, 15) && !headerRow; r++) {
      const found = new Map<string, number[]>();
      ws.getRow(r).eachCell((cell, c) => {
        const h = key(cellText(cell.value));
        if (h) found.set(h, [...(found.get(h) ?? []), c]);
      });
      if (need.every((h) => found.has(h))) {
        headerRow = r;
        found.forEach((v, k) => cols.set(k, v));
      }
    }
    if (!headerRow)
      throw new BadRequestException(
        `This doesn't look like a ${kind === 'core-items' ? 'core item' : kind === 'kitchen' ? 'Central Kitchen' : kind === 'menu' ? 'website menu' : 'platform menu'} recipe file. It needs the columns: ${need.join(', ')}. Use the file from "Export recipes" as a template.`,
      );
    const rows: Sheet['rows'] = [];
    for (let r = headerRow + 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const get = (h: string, nth = 0) => {
        const c = cols.get(h)?.[nth];
        return c ? clean(cellText(row.getCell(c).value)) : '';
      };
      let any = false;
      row.eachCell((cell) => {
        if (cellText(cell.value).trim()) any = true;
      });
      if (any) rows.push({ n: r, get });
    }
    if (rows.length === 0)
      throw new BadRequestException(
        'The file has no recipe rows under the header.',
      );
    return { cols, rows };
  }

  // Quantity in the item's own unit. Accepts the item's unit or its second unit.
  private qtyFor(
    text: string,
    unitText: string,
    item: ItemRow,
    row: number,
    errors: ImportResult['errors'],
  ): number | null {
    const q = Number(text.replace(/,/g, ''));
    if (!text || !Number.isFinite(q) || q <= 0) {
      errors.push({
        row,
        message: `Quantity for "${item.name}" must be a number above 0.`,
      });
      return null;
    }
    const u = key(unitText);
    if (!u || u === key(item.unit)) return r3(q);
    if (
      item.alt_unit &&
      u === key(item.alt_unit) &&
      num(item.alt_per_base) > 0
    ) {
      const base = r3(q / num(item.alt_per_base));
      if (base <= 0) {
        errors.push({
          row,
          message: `${q} ${item.alt_unit} of "${item.name}" is too small.`,
        });
        return null;
      }
      return base;
    }
    errors.push({
      row,
      message: `"${item.name}" is measured in ${item.unit}${item.alt_unit ? ` (or ${item.alt_unit})` : ''}, not "${unitText}".`,
    });
    return null;
  }

  private async items(): Promise<ItemIndex> {
    const rows: ItemRow[] = await this.ds.query(
      `SELECT i.id, i.code, i.name, i.kind, i.is_active, i.alt_per_base,
              u.name AS unit, au.name AS alt_unit
       FROM inventory_items i
       JOIN inventory_units u ON u.id = i.unit_id
       LEFT JOIN inventory_units au ON au.id = i.alt_unit_id`,
    );
    return {
      byCode: new Map(rows.map((r) => [r.code.toUpperCase(), r])),
      byName: new Map(rows.map((r) => [key(r.name), r])),
    };
  }

  private findItem(
    idx: ItemIndex,
    code: string,
    name: string,
    row: number,
    errors: ImportResult['errors'],
  ): ItemRow | null {
    if (code) {
      const it = idx.byCode.get(code.toUpperCase());
      if (it) return it;
      if (!name) {
        errors.push({
          row,
          message: `No inventory item has the code ${code}.`,
        });
        return null;
      }
    }
    const it = idx.byName.get(key(name));
    if (!it)
      errors.push({
        row,
        message: `No inventory item named "${name}"${code ? ` (or with code ${code})` : ''}.`,
      });
    return it ?? null;
  }

  // ── Core items ──────────────────────────────────────────────────────────

  private async planCoreItems(s: Sheet): Promise<Plan> {
    const errors: ImportResult['errors'] = [];
    const idx = await this.items();
    const cores: {
      id: string;
      name: string;
      is_active: number;
      description: string | null;
    }[] = await this.ds.query(
      'SELECT id, name, is_active, description FROM core_items',
    );
    const coreByName = new Map(cores.map((c) => [key(c.name), c]));
    const saved: { core_item_id: string; item_id: string; quantity: string }[] =
      await this.ds.query(
        'SELECT core_item_id, item_id, quantity FROM core_item_ingredients',
      );

    type G = {
      name: string;
      rows: number[];
      status?: boolean;
      description?: string;
      lines: (Line & { row: number })[];
    };
    const groups = new Map<string, G>();
    for (const r of s.rows) {
      const name = r.get('core item');
      if (!name) {
        errors.push({ row: r.n, message: 'Core item name is missing.' });
        continue;
      }
      if (name.length > 255) {
        errors.push({
          row: r.n,
          message: 'Core item name is longer than 255 characters.',
        });
        continue;
      }
      const g = groups.get(key(name)) ?? { name, rows: [], lines: [] };
      groups.set(key(name), g);
      g.rows.push(r.n);
      const st = key(r.get('status'));
      if (st) {
        if (st === 'active' || st === 'inactive') g.status ??= st === 'active';
        else
          errors.push({
            row: r.n,
            message: `Status must be Active or Inactive, not "${r.get('status')}".`,
          });
      }
      const desc = r.get('description');
      if (desc) {
        if (desc.length > 500)
          errors.push({
            row: r.n,
            message: 'Description is longer than 500 characters.',
          });
        else g.description ??= desc;
      }
      const ingName = r.get('ingredient');
      const code = r.get('code');
      if ((!ingName || ingName === '(no ingredients)') && !code) continue;
      const it = this.findItem(idx, code, ingName, r.n, errors);
      if (!it) continue;
      const q = this.qtyFor(r.get('quantity'), r.get('unit'), it, r.n, errors);
      if (q === null) continue;
      if (g.lines.some((l) => l.item_id === it.id)) {
        errors.push({
          row: r.n,
          message: `"${it.name}" is listed twice for "${name}". Put its full quantity on one row.`,
        });
        continue;
      }
      g.lines.push({ item_id: it.id, quantity: q, row: r.n });
    }

    // Not bought yet: allowed, the recipe is paused until they are in stock (said in the note).
    const arrived = await arrivedItemIds(this.ds.manager, [
      ...new Set(
        [...groups.values()].flatMap((g) => g.lines.map((l) => l.item_id)),
      ),
    ]);
    const itemName = new Map(
      [...idx.byCode.values()].map((i) => [i.id, i.name]),
    );
    const waitNote = (lines: Line[]) => {
      const names = lines
        .filter((l) => !arrived.has(l.item_id))
        .map((l) => itemName.get(l.item_id) ?? '');
      return names.length
        ? {
            note: `Paused until in stock (not bought yet): ${names.join(', ')}`,
          }
        : {};
    };

    const out: ImportGroup[] = [];
    const steps: (() => Promise<unknown>)[] = [];
    for (const g of groups.values()) {
      const existing = coreByName.get(key(g.name));
      const current = existing
        ? saved
            .filter((x) => x.core_item_id === existing.id)
            .map((x) => ({ item_id: x.item_id, quantity: num(x.quantity) }))
        : [];
      const before = errors.length;
      if (g.lines.length === 0)
        errors.push({
          row: g.rows[0],
          message: `"${g.name}" needs at least one ingredient.`,
        });
      if (g.lines.length > 100)
        errors.push({
          row: g.rows[0],
          message: `"${g.name}" has more than 100 ingredients.`,
        });
      for (const l of g.lines) {
        if (current.some((c) => c.item_id === l.item_id)) continue;
        const it = [...idx.byCode.values()].find((x) => x.id === l.item_id)!;
        if (!num(it.is_active))
          errors.push({
            row: l.row,
            message: `"${it.name}" is inactive and can't be added to a recipe.`,
          });
      }
      const lines = g.lines.map(({ item_id, quantity }) => ({
        item_id,
        quantity,
      }));
      if (errors.length > before) {
        out.push({ name: g.name, action: 'error', lines: lines.length });
        continue;
      }
      if (!existing) {
        out.push({
          name: g.name,
          action: 'create',
          lines: lines.length,
          ...waitNote(lines),
        });
        steps.push(() =>
          this.coreItems.create({
            name: g.name,
            description: g.description,
            is_active: g.status ?? true,
            ingredients: lines,
          }),
        );
        continue;
      }
      const statusChange =
        g.status !== undefined && g.status !== !!num(existing.is_active);
      const descChange =
        g.description !== undefined &&
        g.description !== (existing.description ?? '');
      if (sameRecipe(lines, current) && !statusChange && !descChange) {
        out.push({
          name: existing.name,
          action: 'unchanged',
          lines: lines.length,
        });
        continue;
      }
      out.push({
        name: existing.name,
        action: 'update',
        lines: lines.length,
        ...waitNote(lines),
      });
      steps.push(() =>
        this.coreItems.update(existing.id, {
          ingredients: lines,
          ...(statusChange ? { is_active: g.status } : {}),
          ...(descChange ? { description: g.description } : {}),
        }),
      );
    }
    return { groups: out, errors, steps };
  }

  // ── Central Kitchen final products ──────────────────────────────────────

  private async planKitchen(s: Sheet): Promise<Plan> {
    const errors: ImportResult['errors'] = [];
    const idx = await this.items();
    const units: { id: string; name: string }[] = await this.ds.query(
      'SELECT id, name FROM inventory_units',
    );
    const unitByName = new Map(units.map((u) => [key(u.name), u]));
    const finals: {
      id: string;
      code: string;
      name: string;
      unit_id: string;
      unit: string;
      yield_quantity: string | null;
      is_active: number;
    }[] = await this.ds.query(
      `SELECT i.id, i.code, i.name, i.unit_id, u.name AS unit, i.yield_quantity, i.is_active
         FROM inventory_items i JOIN inventory_units u ON u.id = i.unit_id WHERE i.kind = 'FINAL'`,
    );
    const saved: {
      final_item_id: string;
      raw_item_id: string;
      quantity: string;
    }[] = await this.ds.query(
      'SELECT final_item_id, raw_item_id, quantity FROM kitchen_recipe_lines',
    );

    // The two "Unit" columns: the product's (1st) and the raw material's (2nd).
    type G = {
      name: string;
      code: string;
      rows: number[];
      status?: boolean;
      yield?: number;
      unit?: string;
      lines: (Line & { row: number })[];
    };
    const groups = new Map<string, G>();
    for (const r of s.rows) {
      const name = r.get('final product');
      const code = r.get('code');
      if (!name && !code) {
        errors.push({ row: r.n, message: 'Final product name is missing.' });
        continue;
      }
      const byCode = code
        ? finals.find((f) => f.code.toUpperCase() === code.toUpperCase())
        : undefined;
      const gk = byCode ? `id:${byCode.id}` : `name:${key(name)}`;
      const g = groups.get(gk) ?? {
        name: byCode?.name ?? name,
        code,
        rows: [],
        lines: [],
      };
      groups.set(gk, g);
      g.rows.push(r.n);
      const st = key(r.get('status'));
      if (st) {
        if (st === 'active' || st === 'inactive') g.status ??= st === 'active';
        else
          errors.push({
            row: r.n,
            message: `Status must be Active or Inactive, not "${r.get('status')}".`,
          });
      }
      const y = r.get('1 batch makes');
      if (y && g.yield === undefined) {
        const n = Number(y.replace(/,/g, ''));
        if (!Number.isFinite(n) || n <= 0)
          errors.push({
            row: r.n,
            message: '"1 batch makes" must be a number above 0.',
          });
        else g.yield = r3(n);
      }
      const pu = r.get('unit', 0);
      if (pu && !g.unit) g.unit = pu;
      const rawName = r.get('raw material');
      const rawCode = r.get('raw code');
      if ((!rawName || rawName === '(no recipe)') && !rawCode) continue;
      const it = this.findItem(idx, rawCode, rawName, r.n, errors);
      if (!it) continue;
      if (it.kind !== 'RAW') {
        errors.push({
          row: r.n,
          message: `"${it.name}" is a final product; recipes use raw materials.`,
        });
        continue;
      }
      const q = this.qtyFor(
        r.get('per batch'),
        r.get('unit', 1),
        it,
        r.n,
        errors,
      );
      if (q === null) continue;
      if (g.lines.some((l) => l.item_id === it.id)) {
        errors.push({
          row: r.n,
          message: `"${it.name}" is listed twice for "${g.name}". Put its full quantity on one row.`,
        });
        continue;
      }
      g.lines.push({ item_id: it.id, quantity: q, row: r.n });
    }

    const out: ImportGroup[] = [];
    const steps: (() => Promise<unknown>)[] = [];
    for (const g of groups.values()) {
      const before = errors.length;
      const existing =
        finals.find(
          (f) => g.code && f.code.toUpperCase() === g.code.toUpperCase(),
        ) ?? finals.find((f) => key(f.name) === key(g.name));
      const lines = g.lines.map(({ item_id, quantity }) => ({
        item_id,
        quantity,
      }));
      if (lines.length === 0)
        errors.push({
          row: g.rows[0],
          message: `"${g.name}" needs at least one raw material.`,
        });
      if (lines.length > 100)
        errors.push({
          row: g.rows[0],
          message: `"${g.name}" has more than 100 raw materials.`,
        });
      const unit = g.unit ? unitByName.get(key(g.unit)) : undefined;
      if (g.unit && !unit)
        errors.push({
          row: g.rows[0],
          message: `There is no unit called "${g.unit}". Add it on the Inventory > Units tab first.`,
        });
      if (existing) {
        if (unit && unit.id !== existing.unit_id)
          errors.push({
            row: g.rows[0],
            message: `"${existing.name}" is measured in ${existing.unit}; its unit can't be changed by import.`,
          });
      } else {
        if (!g.name)
          errors.push({
            row: g.rows[0],
            message: 'Final product name is missing.',
          });
        else if (idx.byName.has(key(g.name)))
          errors.push({
            row: g.rows[0],
            message: `An inventory item named "${g.name}" already exists and isn't a final product.`,
          });
        if (g.code && idx.byCode.has(g.code.toUpperCase()))
          errors.push({
            row: g.rows[0],
            message: `The code ${g.code} is already used by "${idx.byCode.get(g.code.toUpperCase())!.name}".`,
          });
        if (g.code && !/^[A-Za-z0-9][A-Za-z0-9_-]{0,19}$/.test(g.code))
          errors.push({
            row: g.rows[0],
            message: `Code "${g.code}": up to 20 letters, numbers, - or _.`,
          });
        if (!unit && !g.unit)
          errors.push({
            row: g.rows[0],
            message: `"${g.name}" needs a Unit (the product's unit).`,
          });
        if (g.yield === undefined)
          errors.push({
            row: g.rows[0],
            message: `"${g.name}" needs "1 batch makes".`,
          });
      }
      if (errors.length > before) {
        out.push({ name: g.name, action: 'error', lines: lines.length });
        continue;
      }
      if (!existing) {
        out.push({
          name: g.name,
          action: 'create',
          lines: lines.length,
          note: g.code ? `code ${g.code.toUpperCase()}` : 'next T- code',
        });
        steps.push(async () => {
          await this.kitchen.createFinalProduct({
            name: g.name,
            unit_id: unit!.id,
            yield_quantity: g.yield!,
            recipe: lines,
          });
          const made: { id: string }[] = await this.ds.query(
            "SELECT id FROM inventory_items WHERE kind = 'FINAL' AND LOWER(name) = LOWER(?)",
            [g.name],
          );
          if (made[0] && g.code)
            await this.inventory.updateItem(made[0].id, { code: g.code });
          if (made[0] && g.status === false)
            await this.kitchen.updateFinalProduct(made[0].id, {
              is_active: false,
            });
        });
        continue;
      }
      const current = saved
        .filter((x) => x.final_item_id === existing.id)
        .map((x) => ({ item_id: x.raw_item_id, quantity: num(x.quantity) }));
      const yieldChange =
        g.yield !== undefined &&
        r3(g.yield) !== r3(num(existing.yield_quantity));
      const statusChange =
        g.status !== undefined && g.status !== !!num(existing.is_active);
      if (sameRecipe(lines, current) && !yieldChange && !statusChange) {
        out.push({
          name: existing.name,
          action: 'unchanged',
          lines: lines.length,
        });
        continue;
      }
      out.push({ name: existing.name, action: 'update', lines: lines.length });
      steps.push(() =>
        this.kitchen.updateFinalProduct(existing.id, {
          recipe: lines,
          ...(yieldChange ? { yield_quantity: g.yield } : {}),
          ...(statusChange ? { is_active: g.status } : {}),
        }),
      );
    }
    return { groups: out, errors, steps };
  }

  // ── Website / platform menu items ───────────────────────────────────────

  private async planMenu(s: Sheet, kind: 'menu' | 'platform'): Promise<Plan> {
    const errors: ImportResult['errors'] = [];
    const cores: { id: string; name: string; is_active: number }[] =
      await this.ds.query('SELECT id, name, is_active FROM core_items');
    const coreByName = new Map(cores.map((c) => [key(c.name), c]));
    const items: {
      id: string;
      platform: string | null;
      name: string;
      category: string | null;
    }[] =
      kind === 'menu'
        ? await this.ds.query(
            `SELECT m.id, NULL AS platform, m.name, mc.name AS category
             FROM menu_items m LEFT JOIN menu_categories mc ON mc.id = m.category_id`,
          )
        : await this.ds.query(
            'SELECT id, platform, name, category FROM platform_menu_items',
          );
    const saved: { owner: string; core_item_id: string; quantity: string }[] =
      kind === 'menu'
        ? await this.ds.query(
            'SELECT menu_item_id AS owner, core_item_id, quantity FROM menu_item_components',
          )
        : await this.ds.query(
            'SELECT platform_menu_item_id AS owner, core_item_id, quantity FROM platform_menu_item_components',
          );

    type G = {
      label: string;
      id: string;
      rows: number[];
      lines: { core_item_id: string; quantity: number; row: number }[];
    };
    const groups = new Map<string, G>();
    for (const r of s.rows) {
      const name = r.get('menu item');
      const platform =
        kind === 'platform' ? r.get('platform').toUpperCase() : '';
      const category = r.get('category');
      if (!name) {
        errors.push({ row: r.n, message: 'Menu item name is missing.' });
        continue;
      }
      if (kind === 'platform' && !platform) {
        errors.push({
          row: r.n,
          message: 'Platform is missing (e.g. FOODPANDA).',
        });
        continue;
      }
      let matches = items.filter(
        (i) =>
          key(i.name) === key(name) &&
          (kind === 'menu' || (i.platform ?? '').toUpperCase() === platform),
      );
      if (matches.length > 1 && category)
        matches = matches.filter(
          (i) => key(i.category ?? '') === key(category),
        );
      const label = kind === 'platform' ? `${platform} · ${name}` : name;
      if (matches.length === 0) {
        errors.push({
          row: r.n,
          message: `No ${kind === 'menu' ? 'website' : platform} menu item named "${name}". Add it on the menu page first.`,
        });
        continue;
      }
      if (matches.length > 1) {
        errors.push({
          row: r.n,
          message: `More than one menu item is named "${name}"; fill in its Category to say which.`,
        });
        continue;
      }
      const target = matches[0];
      const g = groups.get(target.id) ?? {
        label,
        id: target.id,
        rows: [],
        lines: [],
      };
      groups.set(target.id, g);
      g.rows.push(r.n);
      const coreName = r.get('core item');
      if (!coreName) {
        errors.push({
          row: r.n,
          message: `Core item is missing for "${name}".`,
        });
        continue;
      }
      const c = coreByName.get(key(coreName));
      if (!c) {
        errors.push({ row: r.n, message: `No core item named "${coreName}".` });
        continue;
      }
      const qText = r.get('quantity');
      const q = Number(qText.replace(/,/g, ''));
      if (!qText || !Number.isFinite(q) || q <= 0) {
        errors.push({
          row: r.n,
          message: `Quantity for "${coreName}" must be a number above 0.`,
        });
        continue;
      }
      if (g.lines.some((l) => l.core_item_id === c.id)) {
        errors.push({
          row: r.n,
          message: `"${c.name}" is listed twice for "${name}". Put its full quantity on one row.`,
        });
        continue;
      }
      g.lines.push({ core_item_id: c.id, quantity: r3(q), row: r.n });
    }

    const out: ImportGroup[] = [];
    const steps: (() => Promise<unknown>)[] = [];
    for (const g of groups.values()) {
      const before = errors.length;
      const current = saved.filter((x) => x.owner === g.id);
      for (const l of g.lines) {
        const c = cores.find((x) => x.id === l.core_item_id)!;
        if (!num(c.is_active) && !current.some((x) => x.core_item_id === c.id))
          errors.push({
            row: l.row,
            message: `"${c.name}" is inactive and can't be added to a menu.`,
          });
      }
      if (g.lines.length > 100)
        errors.push({
          row: g.rows[0],
          message: `"${g.label}" has more than 100 core items.`,
        });
      const lines = g.lines.map(({ core_item_id, quantity }) => ({
        core_item_id,
        quantity,
      }));
      if (errors.length > before) {
        out.push({ name: g.label, action: 'error', lines: lines.length });
        continue;
      }
      const same =
        lines.length === current.length &&
        lines.every((l) =>
          current.some(
            (x) =>
              x.core_item_id === l.core_item_id &&
              r3(num(x.quantity)) === l.quantity,
          ),
        );
      if (same) {
        out.push({ name: g.label, action: 'unchanged', lines: lines.length });
        continue;
      }
      out.push({ name: g.label, action: 'update', lines: lines.length });
      steps.push(() => this.menus.set(kind, g.id, lines));
    }
    return { groups: out, errors, steps };
  }
}

interface ItemRow {
  id: string;
  code: string;
  name: string;
  kind: 'RAW' | 'FINAL';
  is_active: number;
  unit: string;
  alt_unit: string | null;
  alt_per_base: string | null;
}
interface ItemIndex {
  byCode: Map<string, ItemRow>;
  byName: Map<string, ItemRow>;
}
interface Plan {
  groups: ImportGroup[];
  errors: ImportResult['errors'];
  steps: (() => Promise<unknown>)[];
}
