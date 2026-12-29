import { EntityManager } from 'typeorm';
import { unitCosts } from './unit-cost.util';

/**
 * FIFO costing: whatever was entered first is used first, at the price it was
 * bought for. Stock at one place (central, or one outlet) is a queue of
 * "layers": each purchase / transfer-in is a layer with a quantity and a price
 * per unit, in the order it was entered. Because the oldest layer is always
 * used first, how much has been used so far (`consumed`) tells us exactly
 * which layers are used up and which are left - so nothing extra has to be
 * stored per sale, and editing or undoing an entry keeps everything
 * consistent by construction.
 *
 *   consumed (central) = sent to outlets + sent to the Central Kitchen
 *                        + set to zero by a Stock Reset
 *   consumed (outlet)  = everything that came in - what is on hand now
 */

const num = (v: unknown): number =>
  v === null || v === undefined ? 0 : Number(v);
const money = (v: number): number => Math.round(v * 100) / 100;

export interface Layer {
  qty: number;
  unit: number; // price per unit
}

// Cost of the next `take` units after `consumed` units have been used from
// the front of the queue. Units beyond the queue are priced at `fallback`.
export function fifoCost(
  layers: Layer[],
  consumed: number,
  take: number,
  fallback: number,
): number {
  let skip = Math.max(consumed, 0);
  let need = take;
  let cost = 0;
  for (const l of layers) {
    if (need <= 1e-9) break;
    let q = l.qty;
    if (skip > 0) {
      const s = Math.min(skip, q);
      skip -= s;
      q -= s;
    }
    if (q <= 1e-9) continue;
    const t = Math.min(q, need);
    cost += t * l.unit;
    need -= t;
  }
  if (need > 1e-9) cost += need * fallback;
  return money(cost);
}

export interface BatchPart {
  quantity: number;
  unit_price: number;
  cost: number;
}

// Which layers the next `take` units come from, and what each part costs.
// Units beyond the queue are priced at `fallback`.
export function fifoBreakdown(
  layers: Layer[],
  consumed: number,
  take: number,
  fallback: number,
): BatchPart[] {
  const parts: BatchPart[] = [];
  let need = take;
  for (const l of remainingLayers(layers, consumed)) {
    if (need <= 1e-9) break;
    const t = Math.min(l.qty, need);
    parts.push({ quantity: t, unit_price: l.unit, cost: money(t * l.unit) });
    need -= t;
  }
  if (need > 1e-9)
    parts.push({ quantity: need, unit_price: fallback, cost: money(need * fallback) });
  return parts;
}

// What is left in the queue after `consumed` units were used, oldest first.
export function remainingLayers(layers: Layer[], consumed: number): Layer[] {
  let skip = Math.max(consumed, 0);
  const out: Layer[] = [];
  for (const l of layers) {
    let q = l.qty;
    if (skip > 0) {
      const s = Math.min(skip, q);
      skip -= s;
      q -= s;
    }
    if (q > 1e-9) out.push({ qty: q, unit: l.unit });
  }
  return out;
}

export function layersValue(layers: Layer[]): number {
  return money(layers.reduce((s, l) => s + l.qty * l.unit, 0));
}

// Price of the next unit to be used (the oldest layer left), or null.
export function nextUnitPrice(
  layers: Layer[],
  consumed: number,
): number | null {
  return remainingLayers(layers, consumed)[0]?.unit ?? null;
}

async function fallbackUnit(m: EntityManager, itemId: string): Promise<number> {
  return (await unitCosts(m, [itemId])).get(itemId) ?? 0;
}

// ── Central ────────────────────────────────────────────────────────────────

export interface Queue {
  layers: Layer[];
  consumed: number;
  fallback: number;
}

// Central purchases in the order they were entered, and how much of the item
// has left central stock (to outlets and to the Central Kitchen).
export async function centralQueue(
  m: EntityManager,
  itemId: string,
  skip: { transferId?: string } = {},
): Promise<Queue> {
  const rows: { quantity: string; total_price: string }[] = await m.query(
    'SELECT quantity, total_price FROM (' +
      'SELECT quantity, total_price, created_at, id FROM inventory_purchases WHERE item_id = ? ' +
      // Stock taken back from outlets is a new layer, at what it cost there.
      'UNION ALL SELECT quantity, value AS total_price, created_at, id FROM stock_reset_lines ' +
      "WHERE item_id = ? AND place = 'CENTRAL' AND active = 1 AND quantity > 0" +
      ') x ORDER BY created_at ASC, id ASC',
    [itemId, itemId],
  );
  const [t]: { q: string | null }[] = await m.query(
    'SELECT SUM(quantity) AS q FROM inventory_transfers WHERE item_id = ?' +
      (skip.transferId ? ' AND id <> ?' : ''),
    skip.transferId ? [itemId, skip.transferId] : [itemId],
  );
  const [k]: { q: string | null }[] = await m.query(
    'SELECT SUM(quantity) AS q FROM kitchen_receipts WHERE item_id = ?',
    [itemId],
  );
  // Set to zero by a Stock Reset: used up, like stock that was sent out.
  const [z]: { q: string | null }[] = await m.query(
    'SELECT SUM(-quantity) AS q FROM stock_reset_lines ' +
      "WHERE item_id = ? AND place = 'CENTRAL' AND active = 1 AND quantity < 0",
    [itemId],
  );
  return {
    layers: rows
      .filter((r) => num(r.quantity) > 0)
      .map((r) => ({
        qty: num(r.quantity),
        unit: num(r.total_price) / num(r.quantity),
      })),
    consumed: num(t?.q) + num(k?.q) + num(z?.q),
    fallback: await fallbackUnit(m, itemId),
  };
}

// Condition for the same-day merges: only add to an entry made after the
// item's last Stock Reset. An older entry happened before the reset, so what
// is sent now can't be part of it.
export const noResetSince = (alias: string): string =>
  'NOT EXISTS (SELECT 1 FROM stock_reset_lines srl ' +
  `WHERE srl.item_id = ${alias}.item_id AND srl.created_at >= ${alias}.created_at)`;

// ── Outlets ────────────────────────────────────────────────────────────────

// One outlet's queue for an item: everything that came in (positive entries),
// oldest first. Entries with no price recorded (older data) use `fallback`.
// `onHand` is the outlet's current stock (before the change being costed).
export async function branchQueue(
  m: EntityManager,
  branchId: string,
  itemId: string,
  onHand: number,
): Promise<Queue> {
  const fallback = await fallbackUnit(m, itemId);
  const rows: { quantity: string; total_price: string | null }[] =
    await m.query(
      'SELECT quantity, total_price FROM branch_stock_movements ' +
        'WHERE branch_id = ? AND item_id = ? AND quantity > 0 ' +
        'ORDER BY created_at ASC, id ASC',
      [branchId, itemId],
    );
  const layers: Layer[] = rows.map((r) => ({
    qty: num(r.quantity),
    unit:
      r.total_price !== null && r.total_price !== undefined
        ? num(r.total_price) / num(r.quantity)
        : fallback,
  }));
  const totalIn = layers.reduce((s, l) => s + l.qty, 0);
  let consumed = totalIn - Math.max(onHand, 0);
  if (consumed < 0) {
    // More on hand than the entries explain (older data): the extra is the
    // oldest stock, priced at the fallback.
    layers.unshift({ qty: -consumed, unit: fallback });
    consumed = 0;
  }
  return { layers, consumed, fallback };
}

export async function branchOnHand(
  m: EntityManager,
  branchId: string,
  itemId: string,
): Promise<number> {
  const [r]: { q: string | null }[] = await m.query(
    'SELECT quantity AS q FROM branch_stock WHERE branch_id = ? AND item_id = ?',
    [branchId, itemId],
  );
  return num(r?.q);
}

// FIFO cost of taking `take` units out of an outlet right now (call before
// the stock row is changed).
export async function branchTakeCost(
  m: EntityManager,
  branchId: string,
  itemId: string,
  take: number,
): Promise<number> {
  const q = await branchQueue(
    m,
    branchId,
    itemId,
    await branchOnHand(m, branchId, itemId),
  );
  return fifoCost(q.layers, q.consumed, take, q.fallback);
}

// ── Central Kitchen ────────────────────────────────────────────────────────

export async function kitchenOnHand(
  m: EntityManager,
  itemId: string,
): Promise<number> {
  const [r]: { q: string | null }[] = await m.query(
    'SELECT quantity AS q FROM kitchen_stock WHERE item_id = ?',
    [itemId],
  );
  return num(r?.q);
}

// The kitchen's queue for one item. Raw materials: what central sent it
// (priced at central's FIFO cost then). Final products: what it made (priced
// at what the raw materials cost). Oldest entry first; what is on hand now
// tells how much of the queue is used up.
export async function kitchenQueue(
  m: EntityManager,
  itemId: string,
  kind: 'RAW' | 'FINAL',
  // From a locked kitchen row, when the caller has one: a plain read can be
  // older than it inside a transaction.
  lockedOnHand?: number,
): Promise<Queue> {
  const fallback = await fallbackUnit(m, itemId);
  const rows: { quantity: string; v: string | null }[] =
    kind === 'RAW'
      ? await m.query(
          'SELECT quantity, total_value AS v FROM kitchen_receipts WHERE item_id = ? ORDER BY created_at ASC, id ASC',
          [itemId],
        )
      : await m.query(
          'SELECT quantity, v FROM (' +
            'SELECT quantity, cost AS v, created_at, id FROM kitchen_productions WHERE item_id = ? ' +
            // Taken back from outlets (Stock Reset).
            'UNION ALL SELECT quantity, value AS v, created_at, id FROM stock_reset_lines ' +
            "WHERE item_id = ? AND place = 'KITCHEN' AND active = 1 AND quantity > 0" +
            ') x ORDER BY created_at ASC, id ASC',
          [itemId, itemId],
        );
  const layers: Layer[] = rows
    .filter((r) => num(r.quantity) > 0)
    .map((r) => ({
      qty: num(r.quantity),
      unit:
        r.v !== null && r.v !== undefined ? num(r.v) / num(r.quantity) : fallback,
    }));
  const onHand = lockedOnHand ?? (await kitchenOnHand(m, itemId));
  const totalIn = layers.reduce((s, l) => s + l.qty, 0);
  let consumed = totalIn - Math.max(onHand, 0);
  if (consumed < 0) {
    layers.unshift({ qty: -consumed, unit: fallback });
    consumed = 0;
  }
  return { layers, consumed, fallback };
}

// FIFO cost of taking `take` units out of the kitchen right now (call before
// the kitchen stock row is changed).
export async function kitchenTakeCost(
  m: EntityManager,
  itemId: string,
  kind: 'RAW' | 'FINAL',
  take: number,
): Promise<number> {
  const q = await kitchenQueue(m, itemId, kind);
  return fifoCost(q.layers, q.consumed, take, q.fallback);
}

// ── Valuation (all items) ──────────────────────────────────────────────────

export interface FifoWorth {
  // Value of what is left at central / in each outlet, by item.
  central: Map<string, number>;
  branch: Map<string, number>; // `${branchId}:${itemId}`
  // Value of what is left in the Central Kitchen, by item.
  kitchen: Map<string, number>;
  // Price of the next unit to be used at central, by item.
  nextCentral: Map<string, number>;
}

export async function fifoWorth(m: EntityManager): Promise<FifoWorth> {
  const central = new Map<string, number>();
  const branch = new Map<string, number>();
  const nextCentral = new Map<string, number>();
  const kitchen = new Map<string, number>();
  const fallbacks = await unitCosts(m);

  const purchases: { item_id: string; quantity: string; total_price: string }[] =
    await m.query(
      'SELECT item_id, quantity, total_price FROM (' +
        'SELECT item_id, quantity, total_price, created_at, id FROM inventory_purchases ' +
        'UNION ALL SELECT item_id, quantity, value AS total_price, created_at, id FROM ' +
        "stock_reset_lines WHERE place = 'CENTRAL' AND active = 1 AND quantity > 0" +
        ') x ORDER BY created_at ASC, id ASC',
    );
  const outs: { item_id: string; q: string }[] = await m.query(
    'SELECT item_id, SUM(q) AS q FROM (' +
      'SELECT item_id, quantity AS q FROM inventory_transfers UNION ALL ' +
      'SELECT item_id, quantity AS q FROM kitchen_receipts UNION ALL ' +
      'SELECT item_id, -quantity AS q FROM ' +
      "stock_reset_lines WHERE place = 'CENTRAL' AND active = 1 AND quantity < 0" +
      ') x GROUP BY item_id',
  );
  const sent = new Map(outs.map((r) => [r.item_id, num(r.q)]));
  const byItem = new Map<string, Layer[]>();
  for (const p of purchases) {
    if (num(p.quantity) <= 0) continue;
    const list = byItem.get(p.item_id) ?? [];
    list.push({ qty: num(p.quantity), unit: num(p.total_price) / num(p.quantity) });
    byItem.set(p.item_id, list);
  }
  for (const [itemId, layers] of byItem) {
    const left = remainingLayers(layers, sent.get(itemId) ?? 0);
    central.set(itemId, layersValue(left));
    if (left[0]) nextCentral.set(itemId, left[0].unit);
  }

  const moves: {
    branch_id: string;
    item_id: string;
    quantity: string;
    total_price: string | null;
  }[] = await m.query(
    'SELECT branch_id, item_id, quantity, total_price FROM branch_stock_movements ' +
      'WHERE quantity > 0 ORDER BY created_at ASC, id ASC',
  );
  const stock: { branch_id: string; item_id: string; quantity: string }[] =
    await m.query('SELECT branch_id, item_id, quantity FROM branch_stock');
  const onHand = new Map(
    stock.map((s) => [`${s.branch_id}:${s.item_id}`, num(s.quantity)]),
  );
  const bLayers = new Map<string, Layer[]>();
  for (const mv of moves) {
    const k = `${mv.branch_id}:${mv.item_id}`;
    const list = bLayers.get(k) ?? [];
    list.push({
      qty: num(mv.quantity),
      unit:
        mv.total_price !== null && mv.total_price !== undefined
          ? num(mv.total_price) / num(mv.quantity)
          : (fallbacks.get(mv.item_id) ?? 0),
    });
    bLayers.set(k, list);
  }
  for (const [k, have] of onHand) {
    const itemId = k.split(':')[1];
    const fb = fallbacks.get(itemId) ?? 0;
    const layers = bLayers.get(k) ?? [];
    const totalIn = layers.reduce((s, l) => s + l.qty, 0);
    const consumed = totalIn - Math.max(have, 0);
    const left =
      consumed >= 0
        ? remainingLayers(layers, consumed)
        : [{ qty: -consumed, unit: fb }, ...layers];
    branch.set(k, layersValue(left));
  }

  // Central Kitchen: raw materials from central's sends, final products from
  // what was made.
  const kOrdered: { item_id: string; quantity: string; v: string | null }[] =
    await m.query(
      'SELECT item_id, quantity, v FROM (' +
        'SELECT item_id, quantity, total_value AS v, created_at, id FROM kitchen_receipts ' +
        'UNION ALL SELECT item_id, quantity, cost AS v, created_at, id FROM kitchen_productions ' +
        'UNION ALL SELECT item_id, quantity, value AS v, created_at, id FROM stock_reset_lines ' +
        "WHERE place = 'KITCHEN' AND active = 1 AND quantity > 0" +
        ') x ORDER BY created_at ASC, id ASC',
    );
  const kLayers = new Map<string, Layer[]>();
  for (const r of kOrdered) {
    if (num(r.quantity) <= 0) continue;
    const list = kLayers.get(r.item_id) ?? [];
    list.push({
      qty: num(r.quantity),
      unit:
        r.v !== null && r.v !== undefined
          ? num(r.v) / num(r.quantity)
          : (fallbacks.get(r.item_id) ?? 0),
    });
    kLayers.set(r.item_id, list);
  }
  const kStock: { item_id: string; quantity: string }[] = await m.query(
    'SELECT item_id, quantity FROM kitchen_stock',
  );
  for (const s of kStock) {
    const have = num(s.quantity);
    const fb = fallbacks.get(s.item_id) ?? 0;
    const layers = kLayers.get(s.item_id) ?? [];
    const totalIn = layers.reduce((t, l) => t + l.qty, 0);
    const consumed = totalIn - Math.max(have, 0);
    const left =
      consumed >= 0
        ? remainingLayers(layers, consumed)
        : [{ qty: -consumed, unit: fb }, ...layers];
    kitchen.set(s.item_id, layersValue(left));
  }
  return { central, branch, kitchen, nextCentral };
}
