import { EntityManager } from 'typeorm';

// A recipe can be saved before its ingredients have been bought. Until every
// one of them has come in, the core item is waiting: orders take no stock for
// it. It starts working by itself once the last ingredient arrives (nothing is
// stored, so it can't go out of step with the purchases).

// Item ids (of `ids`) that have come in at least once: bought by central or by
// an outlet, or made in the Central Kitchen. An item that later runs out still
// counts, so sales keep being taken from stock (which may go below zero).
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

// True when the recipe has ingredients and all of them have come in.
export function isRecipeReady(
  ingredientIds: string[],
  arrived: Set<string>,
): boolean {
  return ingredientIds.length > 0 && ingredientIds.every((i) => arrived.has(i));
}
