import { stamp } from './recipe-export.service';
import type { Col, ReportDoc, Table } from './report-export';

export interface KitchenStockRow {
  code: string;
  item_name: string;
  unit: string;
  kind: string;
  quantity: number;
  value: number;
}

const COLUMNS: Col[] = [
  { header: 'Code', width: 12 },
  { header: 'Item', width: 36 },
  { header: 'In kitchen', width: 14, align: 'right', kind: 'qty' },
  { header: 'Unit', width: 10 },
  { header: 'Worth (Tk)', width: 16, align: 'right', kind: 'money' },
];

// What the Central Kitchen has now, as on its "Kitchen stock" tab.
export function kitchenStockReport(rows: KitchenStockRow[]): ReportDoc {
  const table = (title: string, list: KitchenStockRow[]): Table => ({
    title,
    note: list.length ? undefined : 'None in the kitchen.',
    columns: COLUMNS,
    rows: list.map((r) => [r.code, r.item_name, r.quantity, r.unit, r.value]),
    // Quantities are in different units, so only the worth is added up.
    footer: ['', 'Total', null, '', sum(list)],
  });
  const noWorth = rows.filter((r) => r.quantity > 0 && !r.value).length;
  const lines = [
    `Stock on ${stamp()}`,
    `Total worth: Tk ${sum(rows).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`,
  ];
  if (noWorth)
    lines.push(
      `${noWorth} item(s) in stock show a worth of 0, usually because their purchase has no price yet.`,
    );
  return {
    title: 'Central Kitchen stock report',
    lines,
    tables: [
      table(
        'Raw materials',
        rows.filter((r) => r.kind !== 'FINAL'),
      ),
      table(
        'Final products',
        rows.filter((r) => r.kind === 'FINAL'),
      ),
    ],
  };
}

const sum = (rows: KitchenStockRow[]) =>
  Math.round(rows.reduce((s, r) => s + r.value, 0) * 100) / 100;
