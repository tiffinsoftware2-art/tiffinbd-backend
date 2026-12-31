// Decides what a "Receive from central" import would do, without touching the
// database (see KitchenReceiveImportService). Rows with no quantity are
// skipped: the template lists every raw material.

export type ReceiveColumn = 'code' | 'name' | 'unit' | 'quantity' | 'note';
export type ReceiveCells = Partial<Record<ReceiveColumn, string>>;

export interface ReceiveSheetRow {
  row: number;
  cells: ReceiveCells;
  // Cells that could not be read (Excel errors).
  problems: string[];
}

export interface ReceiveItem {
  id: string;
  code: string;
  name: string;
  kind: string;
  is_active: boolean;
  unit: string;
  alt_unit: string | null;
  alt_per_base: number | null;
  // In central now.
  stock: number;
}

export interface ReceiveRow {
  row: number;
  item_id: string;
  code: string;
  name: string;
  unit: string;
  // In the item's own unit.
  quantity: number;
  // As typed, when it was in the second unit.
  typed: string | null;
  central: number;
  note: string;
}

export interface ReceivePlan {
  rows: ReceiveRow[];
  skipped: number;
  errors: { row: number; message: string }[];
}

const clean = (s?: string) => (s ?? '').trim().replace(/\s+/g, ' ');
const lower = (s?: string) => clean(s).toLowerCase();
const milli = (v: number) => Math.round(v * 1000);
const show = (v: number) =>
  v.toLocaleString('en-US', { maximumFractionDigits: 3 });

export function planReceive(
  rows: ReceiveSheetRow[],
  items: ReceiveItem[],
): ReceivePlan {
  const byCode = new Map(items.map((i) => [i.code.toUpperCase(), i]));
  const byName = new Map(items.map((i) => [lower(i.name), i]));
  const plan: ReceivePlan = { rows: [], skipped: 0, errors: [] };
  const seen = new Map<string, number>();

  for (const { row, cells, problems } of rows) {
    const fail = (message: string) => plan.errors.push({ row, message });
    if (problems.length) {
      problems.forEach(fail);
      continue;
    }
    const raw = clean(cells.quantity);
    // Commas only between thousands (1,200 or 1,00,000): 1,5 is not 15.
    const typed = /^\d{1,3}(,\d{2,3})*,\d{3}(\.\d+)?$/.test(raw)
      ? raw.replace(/,/g, '')
      : raw;
    if (!typed || Number(typed) === 0) {
      plan.skipped++;
      continue;
    }
    const code = clean(cells.code).toUpperCase();
    const name = clean(cells.name);
    const codeItem = code ? byCode.get(code) : undefined;
    const nameItem = name ? byName.get(lower(name)) : undefined;
    if (!code && !name) {
      fail('Enter the item code or name.');
      continue;
    }
    if (codeItem && nameItem && codeItem !== nameItem) {
      fail(
        `Code ${code} is "${codeItem.name}", but the name is "${nameItem.name}" (${nameItem.code}).`,
      );
      continue;
    }
    const item = codeItem ?? nameItem;
    if (!item) {
      fail(`"${name || code}" is not in the item list.`);
      continue;
    }
    if (item.kind !== 'RAW') {
      fail(
        `"${item.name}" is made in the kitchen; only raw materials come from central.`,
      );
      continue;
    }
    if (!item.is_active) {
      fail(`"${item.name}" is inactive.`);
      continue;
    }
    const n = Number(typed);
    if (!Number.isFinite(n) || n < 0) {
      fail(`"${cells.quantity}" is not a quantity for "${item.name}".`);
      continue;
    }
    const unit = lower(cells.unit);
    const second =
      !!unit &&
      unit !== lower(item.unit) &&
      unit === lower(item.alt_unit ?? '');
    if (unit && unit !== lower(item.unit) && !second) {
      fail(
        `"${item.name}" is counted in ${item.unit}${item.alt_unit ? ` or ${item.alt_unit}` : ''}, not ${clean(cells.unit)}.`,
      );
      continue;
    }
    const quantity =
      milli(second ? n / (Number(item.alt_per_base) || 1) : n) / 1000;
    if (quantity <= 0) {
      fail(`The quantity of "${item.name}" is too small.`);
      continue;
    }
    const first = seen.get(item.id);
    if (first !== undefined) {
      fail(`"${item.name}" is already on row ${first}. Put it on one row.`);
      continue;
    }
    seen.set(item.id, row);
    if (milli(quantity) > milli(item.stock)) {
      fail(
        `Only ${show(Math.max(item.stock, 0))} ${item.unit} of "${item.name}" is in central; the file asks for ${show(quantity)}.`,
      );
      continue;
    }
    const note = clean(cells.note);
    if (note.length > 500) {
      fail('The note is too long (max 500 letters).');
      continue;
    }
    plan.rows.push({
      row,
      item_id: item.id,
      code: item.code,
      name: item.name,
      unit: item.unit,
      quantity,
      typed: second ? `${show(n)} ${item.alt_unit}` : null,
      central: item.stock,
      note,
    });
  }
  return plan;
}
