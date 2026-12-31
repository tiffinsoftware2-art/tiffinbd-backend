import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, In, MoreThan } from 'typeorm';
import type { JwtPayload } from '../auth/auth.service';
import { Branch } from '../branches/entities/branch.entity';
import { BranchStockService } from './branch-stock.service';
import { BranchStock } from './entities/branch-stock.entity';
import {
  BranchStockMovement,
  BranchStockMovementType,
} from './entities/branch-stock-movement.entity';
import { InventoryItem } from './entities/inventory-item.entity';
import { InventoryPurchase } from './entities/inventory-purchase.entity';
import { InventoryTransfer } from './entities/inventory-transfer.entity';
import {
  KitchenProduction,
  KitchenReceipt,
  KitchenStock,
  KitchenTransfer,
} from './entities/kitchen.entities';
import {
  StockPlace,
  StockResetAction,
  StockResetLine,
} from './entities/stock-reset.entities';
import { unitCosts } from './unit-cost.util';
import { emptyValues, FlowField, valueStock } from './stock-report-fifo';

// The whole stock story for a period, in plain numbers:
//   stock at start + bought + made in kitchen − used in kitchen
//     − sold − used ± corrections = stock now
// for the business (central = main store + Central Kitchen, plus outlets) or
// for one outlet, by outlet and by item, in quantity and in money.
//
// Money is quantity × the item's unit cost (average purchase price; final
// products: average production cost), so every line adds up. "Actually
// paid" is the real total of the purchases in the period.

const num = (v: unknown): number =>
  v === null || v === undefined ? 0 : Number(v);
const r3 = (v: number): number => Math.round(v * 1000) / 1000;
const money = (v: number): number => Math.round(v * 100) / 100;

// Per item quantities for one place (main store, kitchen, or an outlet).
type Flow = {
  bought: number; // purchases (main store or outlet's own)
  received: number; // into this place from another (outlet / kitchen)
  sent: number; // out of this place to another
  sold: number; // taken by completed orders (positive number)
  used: number; // recorded by hand (positive number)
  corrections: number; // stock counts (signed)
  made: number; // final products made (kitchen)
  kitchen_used: number; // raw materials used by kitchen production
  moved_in: number; // from another outlet
  moved_out: number; // to another outlet (positive number)
};
const emptyFlow = (): Flow => ({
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

export interface StockMoney {
  opening: number;
  bought: number;
  // Real total paid for purchases in the period.
  paid: number;
  received: number;
  sent: number;
  sold: number;
  used: number;
  corrections: number;
  made: number;
  kitchen_used: number;
  // Between outlets (cancel out for the whole business).
  moved_in: number;
  moved_out: number;
  closing: number;
  closing_central: number;
  closing_kitchen: number;
  closing_outlets: number;
}

export interface OutletRow {
  branch_id: string;
  branch_name: string;
  received: number;
  bought: number;
  paid: number;
  sold: number;
  used: number;
  corrections: number;
  moved_in: number;
  moved_out: number;
  opening_value: number;
  closing_value: number;
}

export interface ItemRow {
  item_id: string;
  item_name: string;
  unit: string;
  kind: 'RAW' | 'FINAL';
  unit_cost: number;
  opening: number;
  bought: number;
  received: number;
  // To outlets (from the main store and from the kitchen).
  sent: number;
  sold: number;
  used: number;
  corrections: number;
  made: number;
  kitchen_used: number;
  moved_in: number;
  moved_out: number;
  closing: number;
  // Central = main store + kitchen.
  closing_central: number;
  closing_kitchen: number;
  closing_outlets: number;
  closing_value: number;
}

export interface StockReport {
  from: string;
  to: string;
  // null = the whole business (central + kitchen + every outlet).
  branch_id: string | null;
  branch_name: string | null;
  money: StockMoney;
  outlets: OutletRow[];
  items: ItemRow[];
}

type Place = { period: Map<string, Flow>; later: Map<string, number> };
const newPlace = (): Place => ({ period: new Map(), later: new Map() });

@Injectable()
export class StockReportService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly stock: BranchStockService,
  ) {}

  async report(
    user: JwtPayload,
    opts: { from: Date; to: Date; branchId?: string },
  ): Promise<StockReport> {
    // Branch Manager / Staff: always their own outlet.
    const branchId = this.stock.resolveBranch(user, opts.branchId);
    const { from, to } = opts;
    const ds = this.dataSource;

    const [
      items,
      branches,
      purchasesAll,
      transfersAll,
      stockRows,
      kitchenRows,
      receiptsAll,
      productionsAll,
      kTransfersAll,
      moves,
      unitCost,
      allMoves,
      resets,
    ] = await Promise.all([
      ds.getRepository(InventoryItem).find({ relations: { unit: true } }),
      ds.getRepository(Branch).find(),
      ds.getRepository(InventoryPurchase).find(),
      ds.getRepository(InventoryTransfer).find(),
      ds.getRepository(BranchStock).find(),
      ds.getRepository(KitchenStock).find(),
      ds.getRepository(KitchenReceipt).find(),
      ds.getRepository(KitchenProduction).find({ relations: { inputs: true } }),
      ds.getRepository(KitchenTransfer).find(),
      // Outlet movements after `from` (older ones don't affect the period).
      ds
        .getRepository(BranchStockMovement)
        .find({ where: { occurred_at: MoreThan(from) } }),
      unitCosts(ds.manager),
      // Every outlet movement ever: FIFO needs the whole history.
      ds.getRepository(BranchStockMovement).find(),
      // Stock Resets at central and in the kitchen (outlets: see movements).
      ds.getRepository(StockResetLine).find({
        where: {
          active: true,
          place: In([StockPlace.CENTRAL, StockPlace.KITCHEN]),
        },
        relations: { reset: true },
      }),
    ]);
    // Money, FIFO: the worth of each place's stock and movements, layer by layer.
    const pv = valueStock(
      {
        purchases: purchasesAll,
        transfers: transfersAll,
        receipts: receiptsAll,
        productions: productionsAll,
        kitchenTransfers: kTransfersAll,
        movements: allMoves,
        resets,
        itemKind: new Map(items.map((i) => [i.id, i.kind])),
        fallback: unitCost,
      },
      from,
      to,
    );
    const branchName = new Map(branches.map((b) => [b.id, b.name]));

    const flow = (m: Map<string, Flow>, key: string): Flow => {
      let f = m.get(key);
      if (!f) m.set(key, (f = emptyFlow()));
      return f;
    };
    const bump = (m: Map<string, number>, key: string, d: number) =>
      m.set(key, (m.get(key) ?? 0) + d);
    const inRange = (d: Date) => d >= from && d <= to;
    const after = (d: Date) => d > to;

    // ── Current quantities ──
    const mainNow = new Map<string, number>();
    for (const p of purchasesAll) bump(mainNow, p.item_id, num(p.quantity));
    for (const t of transfersAll) bump(mainNow, t.item_id, -num(t.quantity));
    for (const r of receiptsAll) bump(mainNow, r.item_id, -num(r.quantity));
    for (const l of resets)
      if (l.place === StockPlace.CENTRAL)
        bump(mainNow, l.item_id, num(l.quantity));
    const kitchenNow = new Map<string, number>();
    for (const k of kitchenRows) kitchenNow.set(k.item_id, num(k.quantity));
    const outletNow = new Map<string, number>(); // `${branch}:${item}`
    for (const s of stockRows)
      outletNow.set(`${s.branch_id}:${s.item_id}`, num(s.quantity));

    // ── Flows in the period, and after it (to roll "now" back to `to`) ──
    const main = newPlace();
    const kitchen = newPlace();
    const outlet = newPlace();
    let paidMain = 0;
    const paidOutlet = new Map<string, number>(); // branch → paid

    for (const p of purchasesAll) {
      const at = new Date(p.purchased_at);
      if (inRange(at)) {
        flow(main.period, p.item_id).bought += num(p.quantity);
        paidMain += num(p.total_price);
      } else if (after(at)) bump(main.later, p.item_id, num(p.quantity));
    }
    for (const t of transfersAll) {
      const at = new Date(t.transferred_at);
      if (inRange(at)) flow(main.period, t.item_id).sent += num(t.quantity);
      else if (after(at)) bump(main.later, t.item_id, -num(t.quantity));
    }
    // Main store → kitchen (moves stock inside central).
    for (const r of receiptsAll) {
      const at = new Date(r.received_at);
      if (inRange(at)) {
        flow(main.period, r.item_id).sent += num(r.quantity);
        flow(kitchen.period, r.item_id).received += num(r.quantity);
      } else if (after(at)) {
        bump(main.later, r.item_id, -num(r.quantity));
        bump(kitchen.later, r.item_id, num(r.quantity));
      }
    }
    // Kitchen production: raw materials in, final product out.
    for (const p of productionsAll) {
      const at = new Date(p.produced_at);
      if (inRange(at)) {
        flow(kitchen.period, p.item_id).made += num(p.quantity);
        for (const i of p.inputs ?? [])
          flow(kitchen.period, i.item_id).kitchen_used += num(i.quantity);
      } else if (after(at)) {
        bump(kitchen.later, p.item_id, num(p.quantity));
        for (const i of p.inputs ?? [])
          bump(kitchen.later, i.item_id, -num(i.quantity));
      }
    }
    // Kitchen → outlets.
    for (const t of kTransfersAll) {
      const at = new Date(t.transferred_at);
      if (inRange(at)) flow(kitchen.period, t.item_id).sent += num(t.quantity);
      else if (after(at)) bump(kitchen.later, t.item_id, -num(t.quantity));
    }
    // Stock Resets: set to zero is a correction; taken back makes "sent"
    // smaller, and "received" at the kitchen that gave it back.
    for (const l of resets) {
      const at = new Date(l.reset.created_at);
      const p = l.place === StockPlace.CENTRAL ? main : kitchen;
      const q = num(l.quantity);
      if (after(at)) bump(p.later, l.item_id, q);
      else if (inRange(at)) {
        const f = flow(p.period, l.item_id);
        if (l.reset.action === StockResetAction.RETURN)
          if (q < 0) f.received += q;
          else f.sent -= q;
        else f.corrections += q;
      }
    }
    // Outlets.
    for (const mv of moves) {
      const at = new Date(mv.occurred_at);
      const key = `${mv.branch_id}:${mv.item_id}`;
      const q = num(mv.quantity);
      if (after(at)) {
        bump(outlet.later, key, q);
        continue;
      }
      if (!inRange(at)) continue;
      const f = flow(outlet.period, key);
      switch (mv.type) {
        case BranchStockMovementType.TRANSFER_IN:
        case BranchStockMovementType.KITCHEN_IN:
        case BranchStockMovementType.RETURN_OUT: // negative: went back
          f.received += q;
          break;
        case BranchStockMovementType.PURCHASE:
          f.bought += q;
          bump(paidOutlet, mv.branch_id, num(mv.total_price));
          break;
        case BranchStockMovementType.SALE:
          f.sold += -q;
          break;
        case BranchStockMovementType.USAGE:
          f.used += -q;
          break;
        case BranchStockMovementType.ADJUSTMENT:
        case BranchStockMovementType.RESET:
          f.corrections += q;
          break;
        case BranchStockMovementType.OUTLET_IN:
          f.moved_in += q;
          break;
        case BranchStockMovementType.OUTLET_OUT:
          f.moved_out += -q;
          break;
      }
    }

    // Quantity at `to` (closing) and at `from` (opening) for one place.
    const closing = (now: Map<string, number>, p: Place, key: string) =>
      (now.get(key) ?? 0) - (p.later.get(key) ?? 0);
    const change = (f: Flow) =>
      f.bought +
      f.received +
      f.made -
      f.sent -
      f.kitchen_used -
      f.sold -
      f.used +
      f.corrections +
      f.moved_in -
      f.moved_out;
    const opening = (now: Map<string, number>, p: Place, key: string) =>
      closing(now, p, key) - change(p.period.get(key) ?? emptyFlow());

    // Outlets in scope.
    const outletKeys = new Set<string>([
      ...outletNow.keys(),
      ...outlet.period.keys(),
      ...outlet.later.keys(),
    ]);
    const scopedKeys = [...outletKeys].filter(
      (k) => !branchId || k.startsWith(`${branchId}:`),
    );
    const withCentral = !branchId;

    // ── By item ──
    const itemRows: ItemRow[] = [];
    for (const it of items) {
      const cost = unitCost.get(it.id) ?? 0;
      const of = emptyFlow();
      let oOpen = 0;
      let oClose = 0;
      for (const k of scopedKeys.filter((k) => k.endsWith(`:${it.id}`))) {
        const f = outlet.period.get(k) ?? emptyFlow();
        of.received += f.received;
        of.bought += f.bought;
        of.sold += f.sold;
        of.used += f.used;
        of.corrections += f.corrections;
        of.moved_in += f.moved_in;
        of.moved_out += f.moved_out;
        oOpen += opening(outletNow, outlet, k);
        oClose += closing(outletNow, outlet, k);
      }
      const mf = withCentral
        ? (main.period.get(it.id) ?? emptyFlow())
        : emptyFlow();
      const kf = withCentral
        ? (kitchen.period.get(it.id) ?? emptyFlow())
        : emptyFlow();
      const mOpen = withCentral ? opening(mainNow, main, it.id) : 0;
      const mClose = withCentral ? closing(mainNow, main, it.id) : 0;
      const kOpen = withCentral ? opening(kitchenNow, kitchen, it.id) : 0;
      const kClose = withCentral ? closing(kitchenNow, kitchen, it.id) : 0;
      // Main store's "sent" includes what went to the kitchen; only count
      // what went to outlets (main → outlets + kitchen → outlets).
      const toOutlets = mf.sent - kf.received + kf.sent;
      const row: ItemRow = {
        item_id: it.id,
        item_name: it.name,
        unit: it.unit?.name ?? '',
        kind: it.kind,
        unit_cost: money(cost),
        opening: r3(mOpen + kOpen + oOpen),
        bought: r3(mf.bought + of.bought),
        received: r3(of.received),
        sent: r3(toOutlets),
        sold: r3(of.sold),
        used: r3(of.used),
        corrections: r3(mf.corrections + kf.corrections + of.corrections),
        made: r3(kf.made),
        kitchen_used: r3(kf.kitchen_used),
        moved_in: r3(of.moved_in),
        moved_out: r3(of.moved_out),
        closing: r3(mClose + kClose + oClose),
        closing_central: r3(mClose + kClose),
        closing_kitchen: r3(kClose),
        closing_outlets: r3(oClose),
        closing_value: money(
          (withCentral
            ? (pv.get(`main:${it.id}`)?.close ?? 0) +
              (pv.get(`kitchen:${it.id}`)?.close ?? 0)
            : 0) +
            scopedKeys
              .filter((k) => k.endsWith(`:${it.id}`))
              .reduce((s, k) => s + (pv.get(k)?.close ?? 0), 0),
        ),
      };
      const anything =
        row.opening ||
        row.bought ||
        row.received ||
        row.sent ||
        row.sold ||
        row.used ||
        row.corrections ||
        row.made ||
        row.kitchen_used ||
        row.moved_in ||
        row.moved_out ||
        row.closing;
      if (anything) itemRows.push(row);
    }
    itemRows.sort(
      (a, b) =>
        a.kind.localeCompare(b.kind) || a.item_name.localeCompare(b.item_name),
    );

    // ── By outlet ──
    const byBranch = new Map<string, string[]>();
    for (const k of scopedKeys) {
      const b = k.split(':')[0];
      const list = byBranch.get(b) ?? [];
      list.push(k);
      byBranch.set(b, list);
    }
    if (branchId && !byBranch.has(branchId)) byBranch.set(branchId, []);
    const outletRows: OutletRow[] = [...byBranch.entries()]
      .map(([b, keys]) => {
        const row: OutletRow = {
          branch_id: b,
          branch_name: branchName.get(b) ?? '',
          received: 0,
          bought: 0,
          paid: money(paidOutlet.get(b) ?? 0),
          sold: 0,
          used: 0,
          corrections: 0,
          moved_in: 0,
          moved_out: 0,
          opening_value: 0,
          closing_value: 0,
        };
        for (const k of keys) {
          const v = pv.get(k);
          if (!v) continue;
          row.received += v.flow.received;
          row.bought += v.flow.bought;
          row.sold += v.flow.sold;
          row.used += v.flow.used;
          row.corrections += v.flow.corrections;
          row.moved_in += v.flow.moved_in;
          row.moved_out += v.flow.moved_out;
          row.opening_value += v.open;
          row.closing_value += v.close;
        }
        for (const f of [
          'received',
          'bought',
          'sold',
          'used',
          'corrections',
          'moved_in',
          'moved_out',
          'opening_value',
          'closing_value',
        ] as const)
          row[f] = money(row[f]);
        return row;
      })
      .sort((a, b) => a.branch_name.localeCompare(b.branch_name));

    // ── Money totals (sum of item rows, so everything adds up) ──
    const ids = itemRows.map((r) => r.item_id);
    const place = (prefix: 'main' | 'kitchen') =>
      withCentral ? ids.map((id) => pv.get(`${prefix}:${id}`)) : [];
    const outlets = ids.flatMap((id) =>
      scopedKeys.filter((k) => k.endsWith(`:${id}`)).map((k) => pv.get(k)),
    );
    const sum = <X>(rows: (X | undefined)[], f: (x: X) => number) =>
      rows.reduce((s, r) => s + (r ? f(r) : 0), 0);
    const fv = (field: FlowField) =>
      (v: { flow: ReturnType<typeof emptyValues> }) => v.flow[field];
    const mainP = place('main');
    const kitP = place('kitchen');
    const open = (v: { open: number }) => v.open;
    const close = (v: { close: number }) => v.close;
    const m: StockMoney = {
      opening: money(sum(mainP, open) + sum(kitP, open) + sum(outlets, open)),
      bought: money(sum(mainP, fv('bought')) + sum(outlets, fv('bought'))),
      paid: money(
        (withCentral ? paidMain : 0) +
          [...paidOutlet.entries()]
            .filter(([b]) => !branchId || b === branchId)
            .reduce((s, [, v]) => s + v, 0),
      ),
      received: money(sum(outlets, fv('received'))),
      // To outlets: main store's sends (less what went to the kitchen) plus
      // the kitchen's.
      sent: money(
        sum(mainP, fv('sent')) -
          sum(kitP, fv('received')) +
          sum(kitP, fv('sent')),
      ),
      sold: money(sum(outlets, fv('sold'))),
      used: money(sum(outlets, fv('used'))),
      corrections: money(
        sum(mainP, fv('corrections')) +
          sum(kitP, fv('corrections')) +
          sum(outlets, fv('corrections')),
      ),
      made: money(sum(kitP, fv('made'))),
      kitchen_used: money(sum(kitP, fv('kitchen_used'))),
      moved_in: money(sum(outlets, fv('moved_in'))),
      moved_out: money(sum(outlets, fv('moved_out'))),
      closing: money(sum(mainP, close) + sum(kitP, close) + sum(outlets, close)),
      closing_central: money(sum(mainP, close) + sum(kitP, close)),
      closing_kitchen: money(sum(kitP, close)),
      closing_outlets: money(sum(outlets, close)),
    };

    return {
      from: from.toISOString(),
      to: to.toISOString(),
      branch_id: branchId,
      branch_name: branchId ? (branchName.get(branchId) ?? null) : null,
      money: m,
      outlets: outletRows,
      items: itemRows,
    };
  }
}
