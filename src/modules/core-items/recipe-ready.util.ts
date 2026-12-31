import { EntityManager } from 'typeorm';

// A recipe works at an outlet only while that outlet has every ingredient in
// stock: enough of each for at least one core item (the same rule as "Out" on
// Branch Stock > Core items). Otherwise it is paused there: orders take no
// stock for it. It works again by itself once the stock is back. Nothing is
// stored, so it can't go out of step with the stock.

export interface RecipeLine {
  item_id: string;
  // Needed for one core item.
  quantity: number | string;
}

const milli = (v: unknown): number => Math.round(Number(v) * 1000);

// Ingredients the outlet doesn't have enough of for even one core item.
// `have`: the outlet's stock by item. Missing = none.
export function shortItemIds(
  recipe: RecipeLine[],
  have: Map<string, number>,
): string[] {
  return recipe
    .filter((r) => milli(have.get(r.item_id) ?? 0) < milli(r.quantity))
    .map((r) => r.item_id);
}

// Outlet id → item id → stock, for the given items.
export async function outletStock(
  m: EntityManager,
  branchIds: string[],
  itemIds: string[],
): Promise<Map<string, Map<string, number>>> {
  const out = new Map<string, Map<string, number>>(
    branchIds.map((b) => [b, new Map<string, number>()]),
  );
  if (branchIds.length === 0 || itemIds.length === 0) return out;
  const rows: { branch_id: string; item_id: string; quantity: string }[] =
    await m.query(
      'SELECT branch_id, item_id, quantity FROM branch_stock WHERE branch_id IN (?) AND item_id IN (?)',
      [branchIds, itemIds],
    );
  for (const r of rows)
    out.get(r.branch_id)?.set(r.item_id, Number(r.quantity));
  return out;
}

// Item ids (of `ids`) that have come in at least once: bought by central or by
// an outlet, or made in the Central Kitchen. Only for pointing out items that
// were never bought; whether a recipe works depends on the outlet's stock.
export async function arrivedItemIds(
  m: EntityManager,
  ids: string[],
): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows: { id: string }[] = await m.query(
    'SELECT DISTINCT item_id AS id FROM inventory_purchases WHERE item_id IN (?) ' +
      "UNION SELECT DISTINCT item_id AS id FROM branch_stock_movements WHERE type = 'PURCHASE' AND item_id IN (?) " +
      'UNION SELECT DISTINCT item_id AS id FROM kitchen_productions WHERE item_id IN (?)',
    [ids, ids, ids],
  );
  return new Set(rows.map((r) => r.id));
}
