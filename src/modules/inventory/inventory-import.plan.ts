// Decides what an item import would do, without touching the database (see
// InventoryImportService).
//
// Rows are matched to existing items by code, then by name. A blank cell on an
// existing item leaves that value as it is. Categories and units that don't
// exist yet are added. Nothing is saved unless every row is fine.

export type ImportColumn =
  | 'code'
  | 'name'
  | 'category'
  | 'unit'
  | 'alt_unit'
  | 'alt_per_base'
  | 'default_quantity'
  | 'default_price'
  | 'reorder_level'
  | 'reorder_quantity'
  | 'is_active';

export interface SheetRow {
  row: number;
  cells: Partial<Record<ImportColumn, string>>;
  // Cells that could not be read (Excel errors).
  problems?: string[];
}

export interface ExistingItem {
  id: string;
  code: string;
  name: string;
  kind: string;
  category_id: string | null;
  unit_id: string;
  alt_unit_id: string | null;
  alt_per_base: number | null;
  default_quantity: number | null;
  default_price: number;
  reorder_level: number | null;
  reorder_quantity: number | null;
  is_active: boolean;
}

export interface Named {
  id: string;
  name: string;
}

// A category or unit named in the file: an existing id, or one to be added.
export type Ref = { id: string } | { add: string };

export interface ItemValues {
  code?: string; // missing on a new item = next free T- number
  name?: string;
  category?: Ref;
  unit?: Ref;
  alt_unit?: Ref | null;
  alt_per_base?: number | null;
  default_quantity?: number;
  default_price?: number;
  reorder_level?: number;
  reorder_quantity?: number;
  is_active?: boolean;
}

export type RowAction = 'create' | 'update' | 'unchanged' | 'error';

export interface PlannedRow {
  row: number;
  code: string;
  name: string;
  action: RowAction;
  note?: string;
  id?: string; // the item being updated
  values: ItemValues;
}

export interface ImportPlan {
  rows: PlannedRow[];
  errors: { row: number; message: string }[];
  newCategories: string[];
  newUnits: { name: string; default_quantity: number }[];
}

const CODE = /^[A-Z0-9][A-Z0-9_-]{0,19}$/;
const clean = (s: string) => s.trim().replace(/\s+/g, ' ');
const lower = (s: string) => clean(s).toLowerCase();

// Default quantity a unit added by an import starts with.
export const unitDefaultQuantity = (name: string): number =>
  ['g', 'gm', 'gram', 'grams', 'ml'].includes(lower(name)) ? 1000 : 1;

export function planImport(
  rows: SheetRow[],
  items: ExistingItem[],
  categories: Named[],
  units: Named[],
  // Items whose unit must not change: they have stock records or are in recipes.
  unitLocked: Set<string>,
): ImportPlan {
  const byCode = new Map(items.map((i) => [i.code.toUpperCase(), i]));
  const byName = new Map(items.map((i) => [lower(i.name), i]));
  const categoryBy = new Map(categories.map((c) => [lower(c.name), c]));
  const unitBy = new Map(units.map((u) => [lower(u.name), u]));
  const unitName = new Map(units.map((u) => [u.id, u.name]));
  const categoryName = new Map(categories.map((c) => [c.id, c.name]));
  const newCategories = new Map<string, string>();
  const newUnits = new Map<string, string>();

  const errors: ImportPlan['errors'] = [];
  const out: PlannedRow[] = [];
  // Which row first used each item, name and code.
  const seen = new Map<string, number>();

  for (const { row, cells, problems } of rows) {
    const bad: string[] = [...(problems ?? [])];
    const get = (c: ImportColumn) => clean(cells[c] ?? '');
    const name = get('name');
    const code = get('code').toUpperCase();

    if (!name && !code) bad.push('Enter the item name.');
    if (name.length > 255) bad.push('The item name is too long.');
    if (code && !CODE.test(code))
      bad.push(`Code "${code}": up to 20 letters, numbers, - or _.`);

    const codeMatch = code ? byCode.get(code) : undefined;
    const nameMatch = name ? byName.get(lower(name)) : undefined;
    if (codeMatch && nameMatch && codeMatch !== nameMatch)
      bad.push(
        `Code ${code} belongs to "${codeMatch.name}", but the name belongs to ${nameMatch.code}.`,
      );
    const item = codeMatch ?? nameMatch;

    // The same item, name or code on two rows.
    const keys = [
      item ? `id:${item.id}` : '',
      name ? `name:${lower(name)}` : '',
      code ? `code:${code}` : '',
    ].filter(Boolean);
    const first = keys.map((k) => seen.get(k)).find((n) => n !== undefined);
    if (first !== undefined) bad.push(`This item is already on row ${first}.`);
    else keys.forEach((k) => seen.set(k, row));

    const shown = {
      row,
      code: code || item?.code || '',
      name: name || item?.name || '',
    };
    if (item?.kind === 'FINAL') {
      if (name && lower(name) !== lower(item.name))
        bad.push(
          `Code ${code} belongs to "${item.name}", which is made in the Central Kitchen.`,
        );
      if (bad.length) {
        for (const message of bad) errors.push({ row, message });
        out.push({ ...shown, action: 'error', values: {} });
        continue;
      }
      out.push({
        ...shown,
        action: 'unchanged',
        note: 'Made in the Central Kitchen: left as it is',
        values: {},
      });
      continue;
    }

    // A number cell; undefined when blank.
    const number = (
      c: ImportColumn,
      label: string,
      places: number,
      min: number,
      max: number,
    ): number | undefined => {
      const text = get(c).replace(/[৳\s]/g, '');
      if (!text) return undefined;
      // Plain numbers only, commas only between digit groups: "1,5" is not 15.
      const plain =
        /^\d+(\.\d+)?$/.test(text) ||
        /^\d{1,3}(,\d{2,3})*,\d{3}(\.\d+)?$/.test(text);
      const raw = plain ? Number(text.replace(/,/g, '')) : NaN;
      const scale = 10 ** places;
      const v = Math.round(raw * scale) / scale;
      if (Math.abs(raw - v) > 1e-9) {
        bad.push(`${label} "${get(c)}" has more than ${places} decimals.`);
        return undefined;
      }
      if (!Number.isFinite(v) || v < min || v > max) {
        bad.push(
          `${label} "${get(c)}" must be a number${min > 0 ? ' above 0' : ', 0 or more'}.`,
        );
        return undefined;
      }
      return v;
    };
    const reference = (
      text: string,
      label: string,
      max: number,
      existing: Map<string, Named>,
      added: Map<string, string>,
    ): Ref | undefined => {
      if (!text) return undefined;
      if (text.length > max) {
        bad.push(`${label} "${text}" is longer than ${max} letters.`);
        return undefined;
      }
      const found = existing.get(lower(text));
      if (found) return { id: found.id };
      if (!added.has(lower(text))) added.set(lower(text), text);
      return { add: added.get(lower(text)) as string };
    };
    const same = (ref: Ref | undefined | null, id: string | null) =>
      !!ref && 'id' in ref && ref.id === id;
    const label = (ref: Ref, names: Map<string, string>) =>
      'id' in ref ? (names.get(ref.id) ?? '') : ref.add;

    const values: ItemValues = {};
    const changes: string[] = [];
    type Shown = string | number | null | undefined;
    const change = (what: string, from: Shown, to: Shown) => {
      const text = (v: Shown) =>
        v === null || v === undefined || v === '' ? 'none' : String(v);
      changes.push(`${what}: ${text(from)} → ${text(to)}`);
    };

    const category = reference(
      get('category'),
      'Category',
      100,
      categoryBy,
      newCategories,
    );
    const unit = reference(get('unit'), 'Unit', 20, unitBy, newUnits);
    const altText = get('alt_unit');
    const removeAlt = lower(altText) === 'none';
    const alt = removeAlt
      ? null
      : reference(altText, 'Second unit', 20, unitBy, newUnits);
    const per = number(
      'alt_per_base',
      'Second units per unit',
      6,
      0.000001,
      1e11,
    );
    const numbers = [
      ['default_quantity', 'Default qty', 3, 0.001, 999999999],
      ['default_price', 'Default price', 2, 0, 99999999],
      ['reorder_level', 'Reorder level', 3, 0, 999999999],
      ['reorder_quantity', 'Reorder qty', 3, 0.001, 999999999],
    ] as const;
    let active: boolean | undefined;
    const activeText = lower(cells.is_active ?? '');
    if (activeText) {
      if (['yes', 'y', 'true', '1', 'active'].includes(activeText))
        active = true;
      else if (['no', 'n', 'false', '0', 'inactive'].includes(activeText))
        active = false;
      else bad.push(`Active "${get('is_active')}" must be yes or no.`);
    }

    // The item's unit and second unit after this row.
    const unitKey = (r: Ref | null | undefined) =>
      !r ? null : 'id' in r ? r.id : `add:${lower(r.add)}`;
    const finalUnit = unitKey(unit) ?? item?.unit_id ?? null;
    const finalAlt =
      alt === undefined ? (item?.alt_unit_id ?? null) : unitKey(alt);
    if (finalAlt && finalAlt === finalUnit)
      bad.push('The second unit must be different from the unit.');
    if (per !== undefined && !finalAlt && !removeAlt)
      bad.push(
        'Second units per unit is filled in, but there is no second unit.',
      );
    const sameAlt = !!item && !!finalAlt && finalAlt === item.alt_unit_id;
    if (alt && per === undefined && !sameAlt)
      bad.push(
        'Enter how many of the second unit make one unit (e.g. 57 for 1 pcs = 57 gm).',
      );

    if (!item) {
      if (!name)
        bad.push(`No item has the code ${code}. Enter a name to add it.`);
      if (!category) bad.push('A new item needs a category.');
      if (!unit) bad.push('A new item needs a unit.');
      values.code = code || undefined;
      values.name = name;
      values.category = category;
      values.unit = unit;
      values.alt_unit = alt ?? null;
      values.alt_per_base = alt ? per : null;
      for (const [c, l, places, min, max] of numbers)
        values[c] = number(c, l, places, min, max);
      values.is_active = active;
    } else {
      if (code && code !== item.code.toUpperCase()) {
        values.code = code;
        change('code', item.code, code);
      }
      if (name && name !== item.name) {
        values.name = name;
        change('name', item.name, name);
      }
      if (category && !same(category, item.category_id)) {
        values.category = category;
        change(
          'category',
          categoryName.get(item.category_id ?? ''),
          label(category, categoryName),
        );
      }
      if (unit && !same(unit, item.unit_id)) {
        if (unitLocked.has(item.id))
          bad.push(
            `"${item.name}" has stock records or recipes in ${unitName.get(item.unit_id)}, so its unit can't be changed.`,
          );
        values.unit = unit;
        change('unit', unitName.get(item.unit_id), label(unit, unitName));
        // The old conversion was for the old unit.
        if (sameAlt && (per === undefined || per === item.alt_per_base))
          bad.push(
            'The unit changes, so enter a new "Second units per unit", or write "none" as the second unit.',
          );
      }
      if (removeAlt && item.alt_unit_id) {
        values.alt_unit = null;
        values.alt_per_base = null;
        change('second unit', unitName.get(item.alt_unit_id), null);
      } else if (alt && !same(alt, item.alt_unit_id)) {
        values.alt_unit = alt;
        values.alt_per_base = per;
        change(
          'second unit',
          unitName.get(item.alt_unit_id ?? ''),
          label(alt, unitName),
        );
      } else if (per !== undefined && sameAlt && per !== item.alt_per_base) {
        values.alt_per_base = per;
        change('second units per unit', item.alt_per_base, per);
      }
      for (const [c, l, places, min, max] of numbers) {
        const v = number(c, l, places, min, max);
        if (v !== undefined && v !== item[c]) {
          values[c] = v;
          change(l.toLowerCase(), item[c], v);
        }
      }
      if (active !== undefined && active !== item.is_active) {
        values.is_active = active;
        change('active', item.is_active ? 'yes' : 'no', active ? 'yes' : 'no');
      }
    }

    if (bad.length) {
      for (const message of bad) errors.push({ row, message });
      out.push({ ...shown, action: 'error', values: {} });
    } else if (!item) {
      out.push({ ...shown, action: 'create', values });
    } else {
      out.push({
        ...shown,
        id: item.id,
        action: changes.length ? 'update' : 'unchanged',
        note: changes.length ? changes.join(', ') : undefined,
        values,
      });
    }
  }

  // Only what rows that will be saved actually use.
  const used = new Set(
    out.flatMap((r) =>
      [r.values.category, r.values.unit, r.values.alt_unit]
        .filter((x): x is Ref => !!x && 'add' in x)
        .map((x) => (x as { add: string }).add),
    ),
  );
  return {
    rows: out,
    errors,
    newCategories: [...newCategories.values()].filter((n) => used.has(n)),
    newUnits: [...newUnits.values()]
      .filter((n) => used.has(n))
      .map((name) => ({ name, default_quantity: unitDefaultQuantity(name) })),
  };
}
