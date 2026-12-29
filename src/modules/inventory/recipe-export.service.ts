import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import {
  buildPdf,
  buildXlsx,
  type Cell,
  type ReportDoc,
} from './report-export';

// Downloads of the recipes people have entered: core items (made from
// inventory items), Central Kitchen final products (made from raw materials),
// and website / platform menu items (made from core items). Excel or PDF.

export type RecipeKind = 'core-items' | 'kitchen' | 'menu' | 'platform';
export type RecipeFormat = 'xlsx' | 'pdf';

export interface RecipeFile {
  buffer: Buffer;
  filename: string;
  contentType: string;
}

const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const ymd = (d: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(d);
export const stamp = () =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Dhaka',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date());

// "≈ 57 gm" when the item has a second unit.
const altText = (qty: number, alt: string | null, per: unknown) =>
  alt && num(per) > 0
    ? `≈ ${(Math.round(qty * num(per) * 1000) / 1000).toLocaleString('en-IN', { maximumFractionDigits: 3 })} ${alt}`
    : '';

@Injectable()
export class RecipeExportService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  async export(kind: RecipeKind, format: RecipeFormat): Promise<RecipeFile> {
    const doc =
      kind === 'core-items'
        ? await this.coreItems()
        : kind === 'kitchen'
          ? await this.kitchen()
          : await this.menu(kind);
    const base = `recipes-${kind}-${ymd(new Date())}`;
    if (format === 'pdf')
      return {
        buffer: await buildPdf(doc, true),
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

  // Core items and the inventory items each one is made from.
  private async coreItems(): Promise<ReportDoc> {
    const rows: {
      core: string;
      active: number;
      description: string | null;
      code: string | null;
      item: string | null;
      qty: string | null;
      unit: string | null;
      alt: string | null;
      per: string | null;
    }[] = await this.ds.query(
      `SELECT c.name AS core, c.is_active AS active, c.description,
              i.code, i.name AS item, ci.quantity AS qty, u.name AS unit,
              au.name AS alt, i.alt_per_base AS per
       FROM core_items c
       LEFT JOIN core_item_ingredients ci ON ci.core_item_id = c.id
       LEFT JOIN inventory_items i ON i.id = ci.item_id
       LEFT JOIN inventory_units u ON u.id = i.unit_id
       LEFT JOIN inventory_units au ON au.id = i.alt_unit_id
       ORDER BY c.name, i.name`,
    );
    const cores = new Set(rows.map((r) => r.core));
    return {
      title: 'Core item recipes',
      lines: [`${cores.size} core item(s) · exported ${stamp()}`],
      tables: [
        {
          title: 'Core items',
          columns: [
            { header: 'Core item', width: 26 },
            { header: 'Status', width: 10 },
            { header: 'Code', width: 10 },
            { header: 'Ingredient', width: 26 },
            { header: 'Quantity', width: 12, align: 'right', kind: 'qty' },
            { header: 'Unit', width: 8 },
            { header: 'In second unit', width: 14 },
            { header: 'Description', width: 30 },
          ],
          rows: rows.map((r): Cell[] => [
            r.core,
            num(r.active) ? 'Active' : 'Inactive',
            r.code ?? '',
            r.item ?? '(no ingredients)',
            r.qty === null ? null : num(r.qty),
            r.unit ?? '',
            r.qty === null ? '' : altText(num(r.qty), r.alt, r.per),
            r.description ?? '',
          ]),
        },
      ],
    };
  }

  // Central Kitchen final products: one batch and the raw materials it uses.
  private async kitchen(): Promise<ReportDoc> {
    const rows: {
      pcode: string;
      product: string;
      active: number;
      yield_qty: string | null;
      punit: string | null;
      rcode: string | null;
      raw: string | null;
      qty: string | null;
      runit: string | null;
      alt: string | null;
      per: string | null;
    }[] = await this.ds.query(
      `SELECT f.code AS pcode, f.name AS product, f.is_active AS active,
              f.yield_quantity AS yield_qty, fu.name AS punit,
              r.code AS rcode, r.name AS raw, l.quantity AS qty, ru.name AS runit,
              au.name AS alt, r.alt_per_base AS per
       FROM inventory_items f
       LEFT JOIN inventory_units fu ON fu.id = f.unit_id
       LEFT JOIN kitchen_recipe_lines l ON l.final_item_id = f.id
       LEFT JOIN inventory_items r ON r.id = l.raw_item_id
       LEFT JOIN inventory_units ru ON ru.id = r.unit_id
       LEFT JOIN inventory_units au ON au.id = r.alt_unit_id
       WHERE f.kind = 'FINAL'
       ORDER BY f.name, r.name`,
    );
    const products = new Set(rows.map((r) => r.product));
    return {
      title: 'Central Kitchen recipes',
      lines: [
        `${products.size} final product(s) · quantities are for one batch · exported ${stamp()}`,
      ],
      tables: [
        {
          title: 'Kitchen products',
          columns: [
            { header: 'Code', width: 10 },
            { header: 'Final product', width: 26 },
            { header: 'Status', width: 10 },
            { header: '1 batch makes', width: 13, align: 'right', kind: 'qty' },
            { header: 'Unit', width: 8 },
            { header: 'Raw code', width: 10 },
            { header: 'Raw material', width: 26 },
            { header: 'Per batch', width: 11, align: 'right', kind: 'qty' },
            { header: 'Unit', width: 8 },
            { header: 'In second unit', width: 14 },
          ],
          rows: rows.map((r): Cell[] => [
            r.pcode,
            r.product,
            num(r.active) ? 'Active' : 'Inactive',
            r.yield_qty === null ? null : num(r.yield_qty),
            r.punit ?? '',
            r.rcode ?? '',
            r.raw ?? '(no recipe)',
            r.qty === null ? null : num(r.qty),
            r.runit ?? '',
            r.qty === null ? '' : altText(num(r.qty), r.alt, r.per),
          ]),
        },
      ],
    };
  }

  // Website or platform menu items and the core items they are made from.
  // Only items that have components are listed.
  private async menu(kind: 'menu' | 'platform'): Promise<ReportDoc> {
    const rows: {
      platform: string | null;
      category: string | null;
      item: string;
      price: string | null;
      core: string;
      qty: string;
    }[] =
      kind === 'menu'
        ? await this.ds.query(
            `SELECT NULL AS platform, mc.name AS category, m.name AS item,
                    m.price, c.name AS core, x.quantity AS qty
             FROM menu_item_components x
             JOIN menu_items m ON m.id = x.menu_item_id
             LEFT JOIN menu_categories mc ON mc.id = m.category_id
             JOIN core_items c ON c.id = x.core_item_id
             ORDER BY mc.name, m.name, c.name`,
          )
        : await this.ds.query(
            `SELECT p.platform, p.category, p.name AS item, p.price,
                    c.name AS core, x.quantity AS qty
             FROM platform_menu_item_components x
             JOIN platform_menu_items p ON p.id = x.platform_menu_item_id
             JOIN core_items c ON c.id = x.core_item_id
             ORDER BY p.platform, p.category, p.name, c.name`,
          );
    const items = new Set(rows.map((r) => `${r.platform ?? ''}|${r.item}`));
    const title =
      kind === 'menu' ? 'Website menu recipes' : 'Platform menu recipes';
    const cols = [
      ...(kind === 'platform' ? [{ header: 'Platform', width: 12 }] : []),
      { header: 'Category', width: 20 },
      { header: 'Menu item', width: 28 },
      {
        header: 'Price',
        width: 10,
        align: 'right' as const,
        kind: 'money' as const,
      },
      { header: 'Core item', width: 26 },
      {
        header: 'Quantity',
        width: 10,
        align: 'right' as const,
        kind: 'qty' as const,
      },
    ];
    return {
      title,
      lines: [
        rows.length
          ? `${items.size} menu item(s) with components · exported ${stamp()}`
          : `No menu items have components yet · exported ${stamp()}`,
      ],
      tables: [
        {
          title: kind === 'menu' ? 'Website menu' : 'Platform menus',
          columns: cols,
          rows: rows.map((r): Cell[] => [
            ...(kind === 'platform' ? [r.platform ?? ''] : []),
            r.category ?? '',
            r.item,
            r.price === null ? null : num(r.price),
            r.core,
            num(r.qty),
          ]),
        },
      ],
    };
  }
}
