import {
  BranchStockMovement,
  BranchStockMovementType,
} from './entities/branch-stock-movement.entity';
import {
  StockPlace,
  StockResetAction,
  StockResetLine,
} from './entities/stock-reset.entities';
import { InventoryPurchase } from './entities/inventory-purchase.entity';
import { InventoryTransfer } from './entities/inventory-transfer.entity';
import {
  KitchenProduction,
  KitchenReceipt,
  KitchenTransfer,
} from './entities/kitchen.entities';

/**
 * FIFO money for the Stock Report. Each place (main store, kitchen, one
 * outlet) is replayed per item in the order things happened: every purchase /
 * delivery in is a layer at its price, every use / sale / send out takes the
 * oldest layers first. That gives, for the period:
 *   - the worth of the stock at the start and the end (the layers left), and
 *   - the worth of every kind of movement (what was really bought / used /
 *     sold / sent, at the prices of the batches it came from).
 * Opening + what came in - what went out = closing, so every line adds up.
 *
 * What one place sends to another (main -> outlet, main -> kitchen, kitchen ->
 * outlet) is worth, at the receiving place, exactly what it cost at the
 * sending place, so nothing is gained or lost in between. The report replays
 * in the order things happened (their dates); the live app uses the order they
 * were entered - the two only differ for back-dated entries.
 */

const num = (v: unknown): number =>
  v === null || v === undefined ? 0 : Number(v);

export type FlowField =
  | 'bought'
  | 'received'
  | 'sent'
  | 'sold'
  | 'used'
  | 'corrections'
  | 'made'
  | 'kitchen_used'
  | 'moved_in'
  | 'moved_out';

export type FlowValues = Record<FlowField, number>;
export const emptyValues = (): FlowValues => ({
  bought: 0,
  received: 0,
  sent: 0,
  sold: 0,
  used: 0,
  corrections: 0,
  made: 0,
  kitchen_used: 0,
  moved_in: 0,
  moved_out: 0,
});

export interface PlaceValue {
  open: number;
  close: number;
  flow: FlowValues;
}

interface Ev {
  at: number;
  created: number;
  field: FlowField;
  qty: number; // positive
  dir: 'in' | 'out';
  unit?: number; // price per unit, for "in"
  // For "out": told what the units cost (so the receiving place can use it).
  onCost?: (cost: number) => void;
  // Signed fields (stock counts): in = +, out = -.
  signed?: boolean;
  // Counts the other way in its field: stock taken back from outlets makes
  // central's "sent" smaller.
  negate?: boolean;
  ref?: string;
}

class Queue {
  private layers: { q: number; u: number }[] = [];
  private head = 0;
  // Taken beyond what was there (oversold). The next stock in covers this
  // first, so a place with nothing on hand is never worth anything.
  private short = 0;
  add(q: number, u: number) {
    const cover = Math.min(this.short, q);
    this.short -= cover;
    q -= cover;
    if (q > 1e-9) this.layers.push({ q, u });
  }
  take(qty: number, fallback: number): number {
    let need = qty;
    let cost = 0;
    while (need > 1e-9 && this.head < this.layers.length) {
      const l = this.layers[this.head];
      const t = Math.min(l.q, need);
      cost += t * l.u;
      l.q -= t;
      need -= t;
      if (l.q <= 1e-9) this.head++;
    }
    if (need > 1e-9) {
      cost += need * fallback;
      this.short += need;
    }
    return cost;
  }
  value(): number {
    let v = 0;
    for (let i = this.head; i < this.layers.length; i++)
      v += this.layers[i].q * this.layers[i].u;
    return v;
  }
}

function replay(
  events: Ev[],
  from: number,
  to: number,
  fallback: number,
): PlaceValue {
  events.sort((a, b) => a.at - b.at || a.created - b.created);
  const q = new Queue();
  const flow = emptyValues();
  let open: number | null = null;
  for (const e of events) {
    if (e.at > to) break;
    if (open === null && e.at >= from) open = q.value();
    const inWindow = e.at >= from;
    if (e.dir === 'in') {
      const v = e.qty * (e.unit ?? fallback);
      q.add(e.qty, e.unit ?? fallback);
      if (inWindow) flow[e.field] += e.negate ? -v : v;
    } else {
      const cost = q.take(e.qty, fallback);
      e.onCost?.(cost);
      if (inWindow) flow[e.field] += e.signed ? -cost : cost;
    }
  }
  const close = q.value();
  return { open: open ?? close, close, flow };
}

export interface ReportData {
  purchases: InventoryPurchase[];
  transfers: InventoryTransfer[];
  receipts: KitchenReceipt[];
  productions: KitchenProduction[]; // with inputs
  kitchenTransfers: KitchenTransfer[];
  movements: BranchStockMovement[]; // all of them
  resets: StockResetLine[]; // active CENTRAL and KITCHEN lines, with reset
  itemKind: Map<string, 'RAW' | 'FINAL'>;
  fallback: Map<string, number>; // average price per unit, by item
}

const t = (d: Date | string): number => new Date(d).getTime();

// A Stock Reset at central or in the kitchen. Set to zero is a correction;
// taken back undoes part of what was sent, and at the kitchen that gave it
// back, part of what was received.
function resetEvent(l: StockResetLine): Ev {
  const q = num(l.quantity);
  const base = {
    at: t(l.reset.created_at),
    created: t(l.created_at),
    qty: Math.abs(q),
  };
  if (l.reset.action === StockResetAction.RETURN && q < 0)
    return { ...base, field: 'received', dir: 'out', signed: true };
  if (l.reset.action === StockResetAction.RETURN)
    return {
      ...base,
      field: 'sent',
      dir: 'in',
      unit: num(l.value) / q,
      negate: true,
    };
  return q > 0
    ? { ...base, field: 'corrections', dir: 'in' }
    : { ...base, field: 'corrections', dir: 'out', signed: true };
}

// Keys: `main:${itemId}`, `kitchen:${itemId}`, `${branchId}:${itemId}`.
export function valueStock(
  d: ReportData,
  from: Date,
  to: Date,
): Map<string, PlaceValue> {
  const F = from.getTime();
  const T = to.getTime();
  const out = new Map<string, PlaceValue>();
  const fb = (itemId: string) => d.fallback.get(itemId) ?? 0;

  // ── Main store ──
  const transferCost = new Map<string, number>();
  const receiptCost = new Map<string, number>();
  const mainEv = new Map<string, Ev[]>();
  const ev = (m: Map<string, Ev[]>, k: string, e: Ev) => {
    const list = m.get(k) ?? [];
    list.push(e);
    m.set(k, list);
  };
  for (const p of d.purchases) {
    if (num(p.quantity) <= 0) continue;
    ev(mainEv, p.item_id, {
      at: t(p.purchased_at),
      created: t(p.created_at),
      field: 'bought',
      qty: num(p.quantity),
      dir: 'in',
      unit: num(p.total_price) / num(p.quantity),
    });
  }
  for (const x of d.transfers)
    ev(mainEv, x.item_id, {
      at: t(x.transferred_at),
      created: t(x.created_at),
      field: 'sent',
      qty: num(x.quantity),
      dir: 'out',
      onCost: (c) => transferCost.set(x.id, c),
    });
  for (const r of d.receipts)
    ev(mainEv, r.item_id, {
      at: t(r.received_at),
      created: t(r.created_at),
      field: 'sent',
      qty: num(r.quantity),
      dir: 'out',
      onCost: (c) => receiptCost.set(r.id, c),
    });
  for (const l of d.resets)
    if (l.place === StockPlace.CENTRAL) ev(mainEv, l.item_id, resetEvent(l));
  for (const [itemId, list] of mainEv)
    out.set(`main:${itemId}`, replay(list, F, T, fb(itemId)));

  // ── Kitchen: raw materials first (they give the cost of what is made) ──
  const prodInputCost = new Map<string, number>();
  const kitchenEv = new Map<string, Ev[]>();
  for (const r of d.receipts)
    ev(kitchenEv, r.item_id, {
      at: t(r.received_at),
      created: t(r.created_at),
      field: 'received',
      qty: num(r.quantity),
      dir: 'in',
      unit:
        (receiptCost.get(r.id) ?? num(r.total_value)) / num(r.quantity) ||
        fb(r.item_id),
    });
  for (const p of d.productions)
    for (const i of p.inputs ?? [])
      ev(kitchenEv, i.item_id, {
        at: t(p.produced_at),
        created: t(p.created_at),
        field: 'kitchen_used',
        qty: num(i.quantity),
        dir: 'out',
        onCost: (c) =>
          prodInputCost.set(p.id, (prodInputCost.get(p.id) ?? 0) + c),
      });
  // ── Kitchen: final products ──
  const kTransferCost = new Map<string, number>();
  for (const p of d.productions)
    ev(kitchenEv, p.item_id, {
      at: t(p.produced_at),
      created: t(p.created_at),
      field: 'made',
      qty: num(p.quantity),
      dir: 'in',
      // set below, once the raw materials have been replayed
      unit: undefined,
      ref: p.id,
    });
  for (const k of d.kitchenTransfers)
    ev(kitchenEv, k.item_id, {
      at: t(k.transferred_at),
      created: t(k.created_at),
      field: 'sent',
      qty: num(k.quantity),
      dir: 'out',
      onCost: (c) => kTransferCost.set(k.id, c),
    });
  for (const l of d.resets)
    if (l.place === StockPlace.KITCHEN) ev(kitchenEv, l.item_id, resetEvent(l));
  // Raw items first, so the cost of each production is known for final items.
  const rawIds = [...kitchenEv.keys()].filter(
    (id) => d.itemKind.get(id) !== 'FINAL',
  );
  const finalIds = [...kitchenEv.keys()].filter(
    (id) => d.itemKind.get(id) === 'FINAL',
  );
  for (const itemId of rawIds)
    out.set(
      `kitchen:${itemId}`,
      replay(kitchenEv.get(itemId)!, F, T, fb(itemId)),
    );
  const prodById = new Map(d.productions.map((p) => [p.id, p]));
  for (const itemId of finalIds) {
    const list = kitchenEv.get(itemId)!;
    // Price of each batch made = what its raw materials cost.
    for (const e of list) {
      if (e.field !== 'made') continue;
      const p = prodById.get(e.ref ?? '');
      const cost = p ? (prodInputCost.get(p.id) ?? num(p.cost)) : 0;
      e.unit = p && num(p.quantity) > 0 ? cost / num(p.quantity) : fb(itemId);
    }
    out.set(`kitchen:${itemId}`, replay(list, F, T, fb(itemId)));
  }

  // ── Outlets ──
  const outletEv = new Map<string, Ev[]>();
  for (const mv of d.movements) {
    const q = num(mv.quantity);
    if (q === 0) continue;
    const key = `${mv.branch_id}:${mv.item_id}`;
    const at = t(mv.occurred_at);
    const created = t(mv.created_at);
    const recorded = (): number | undefined =>
      mv.total_price !== null && mv.total_price !== undefined
        ? num(mv.total_price) / Math.abs(q)
        : undefined;
    const base = { at, created, qty: Math.abs(q) };
    switch (mv.type) {
      case BranchStockMovementType.TRANSFER_IN:
        ev(outletEv, key, {
          ...base,
          field: 'received',
          dir: 'in',
          unit:
            (mv.transfer_id ? transferCost.get(mv.transfer_id) : undefined) !==
            undefined
              ? transferCost.get(mv.transfer_id!)! / base.qty
              : (recorded() ?? fb(mv.item_id)),
        });
        break;
      case BranchStockMovementType.KITCHEN_IN:
        ev(outletEv, key, {
          ...base,
          field: 'received',
          dir: 'in',
          unit:
            (mv.kitchen_transfer_id
              ? kTransferCost.get(mv.kitchen_transfer_id)
              : undefined) !== undefined
              ? kTransferCost.get(mv.kitchen_transfer_id!)! / base.qty
              : (recorded() ?? fb(mv.item_id)),
        });
        break;
      case BranchStockMovementType.PURCHASE:
        ev(outletEv, key, {
          ...base,
          field: 'bought',
          dir: 'in',
          unit: recorded() ?? fb(mv.item_id),
        });
        break;
      case BranchStockMovementType.OUTLET_IN:
        ev(outletEv, key, {
          ...base,
          field: 'moved_in',
          dir: 'in',
          unit: recorded() ?? fb(mv.item_id),
        });
        break;
      case BranchStockMovementType.SALE:
        ev(outletEv, key, { ...base, field: 'sold', dir: 'out' });
        break;
      case BranchStockMovementType.USAGE:
        ev(outletEv, key, { ...base, field: 'used', dir: 'out' });
        break;
      case BranchStockMovementType.OUTLET_OUT:
        ev(outletEv, key, { ...base, field: 'moved_out', dir: 'out' });
        break;
      case BranchStockMovementType.RETURN_OUT:
        ev(outletEv, key, {
          ...base,
          field: 'received',
          dir: 'out',
          signed: true,
        });
        break;
      case BranchStockMovementType.RESET:
      case BranchStockMovementType.ADJUSTMENT:
        ev(
          outletEv,
          key,
          q > 0
            ? {
                ...base,
                field: 'corrections',
                dir: 'in',
                unit: recorded() ?? fb(mv.item_id),
              }
            : { ...base, field: 'corrections', dir: 'out', signed: true },
        );
        break;
    }
  }
  for (const [key, list] of outletEv)
    out.set(key, replay(list, F, T, fb(key.split(':')[1])));

  return out;
}
