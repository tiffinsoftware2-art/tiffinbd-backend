import { EntityManager, In } from 'typeorm';
import { InventoryItem } from './entities/inventory-item.entity';

const num = (v: unknown): number =>
  v === null || v === undefined ? 0 : Number(v);

// An item's default quantity: its own if one was typed, else its unit's.
// `item.unit` must be loaded.
export const itemDefaultQty = (item: InventoryItem): number =>
  item.default_quantity !== null && item.default_quantity !== undefined
    ? num(item.default_quantity)
    : num(item.unit?.default_quantity);

// What one unit of each inventory item is worth, used everywhere stock is
// valued (order costs, kitchen production cost, Stock Report):
//   raw items   - average purchase price (central + outlet purchases)
//   final items - average production cost in the Central Kitchen
//   otherwise   - the item's default price per unit
// `itemIds` omitted = every item.
export async function unitCosts(
  m: EntityManager,
  itemIds?: string[],
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (itemIds && itemIds.length === 0) return out;
  const where = itemIds ? 'WHERE item_id IN (?)' : '';
  const and = itemIds ? 'AND item_id IN (?)' : '';
  const params = itemIds ? [itemIds, itemIds, itemIds] : [];
  const rows: { item_id: string; qty: string; total: string }[] = await m.query(
    'SELECT item_id, SUM(qty) AS qty, SUM(total) AS total FROM (' +
      `SELECT item_id, quantity AS qty, total_price AS total FROM inventory_purchases ${where} ` +
      'UNION ALL ' +
      `SELECT item_id, quantity AS qty, COALESCE(total_price, 0) AS total FROM branch_stock_movements WHERE type = 'PURCHASE' ${and} ` +
      'UNION ALL ' +
      `SELECT item_id, quantity AS qty, cost AS total FROM kitchen_productions ${where}` +
      ') x GROUP BY item_id',
    params,
  );
  for (const r of rows)
    if (num(r.qty) > 0) out.set(r.item_id, num(r.total) / num(r.qty));
  const items = await m.getRepository(InventoryItem).find({
    where: itemIds ? { id: In(itemIds) } : {},
    relations: { unit: true },
  });
  for (const i of items)
    if (!out.has(i.id))
      out.set(i.id, num(i.default_price) / (itemDefaultQty(i) || 1));
  return out;
}
