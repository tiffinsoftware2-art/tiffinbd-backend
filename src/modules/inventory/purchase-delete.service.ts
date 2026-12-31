import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { InventoryPurchase } from './entities/inventory-purchase.entity';
import {
  TraceIn,
  TraceOut,
  TracePlace,
  tracePurchase,
} from './purchase-trace.util';

const num = (v: unknown): number =>
  v === null || v === undefined ? 0 : Number(v);
const milli = (v: unknown): number => Math.round(num(v) * 1000);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// MySQL: lock not available (NOWAIT), lock wait timeout, deadlock.
const BUSY = new Set([3572, 1205, 1213]);

const CENTRAL = 'central';
const KITCHEN = 'kitchen';
const USED_NOTE = 'Used before its purchase was deleted';

export interface PurchaseRemoval {
  item_id: string;
  item_name: string;
  unit: string;
  // Stock taken out, by place.
  removed: { place: string; quantity: number }[];
  // Already sold, used or cooked, so there was nothing left to take out.
  used: number;
}

interface Movement {
  id: string;
  branch_id: string;
  type: string;
  quantity: string;
  total_price: string | null;
  transfer_id: string | null;
  kitchen_transfer_id: string | null;
  branch_transfer_id: string | null;
  reset_id: string | null;
  note: string | null;
}

interface ResetLine {
  id: string;
  reset_id: string;
  place: 'CENTRAL' | 'KITCHEN' | 'OUTLET';
  branch_id: string | null;
  quantity: string;
  value: string;
}

/**
 * Deletes a purchase whatever happened to it (Super Admin). Its units are
 * followed to every place they went (see purchase-trace.util.ts) and taken
 * out there: central, the Central Kitchen, outlets, also after moving between
 * outlets, and out of any Stock Reset so undoing one can't bring them back.
 * The records of sending them get smaller, or go when nothing is left.
 *
 * What was already sold or used stays used: orders keep their cost, and the
 * outlet keeps that part as an adjustment so its history still adds up. Food
 * the kitchen already made stays too. Other purchases are never touched.
 */
@Injectable()
export class PurchaseDeleteService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async remove(id: string): Promise<PurchaseRemoval> {
    const found = await this.dataSource
      .getRepository(InventoryPurchase)
      .findOneBy({ id });
    if (!found) throw new NotFoundException(`Purchase ${id} not found`);
    return this.whenFree(
      (m) => this.removeLocked(m, id, found.item_id),
      'This purchase was not deleted',
    );
  }

  // Runs `work` in a transaction, again if the stock was busy. Locks are taken
  // without waiting, so this can never make an order's own stock update fail
  // with a deadlock. Every read sees what is saved at that moment, so reads
  // after a lock are up to date.
  async whenFree<T>(
    work: (m: EntityManager) => Promise<T>,
    failed: string,
  ): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.dataSource.transaction('READ COMMITTED', work);
      } catch (e) {
        if (!BUSY.has(num((e as { errno?: number }).errno))) throw e;
        if (attempt >= 10)
          throw new ConflictException(
            `Stock is being changed by someone else right now. ${failed}; try again in a moment.`,
          );
        await sleep(100 * attempt);
      }
    }
  }

  // Nobody else can change this item's stock until the transaction ends.
  async lock(m: EntityManager, itemId: string): Promise<void> {
    await m.query(
      'SELECT id FROM inventory_items WHERE id = ? FOR UPDATE NOWAIT',
      [itemId],
    );
    await m.query(
      'SELECT id FROM kitchen_stock WHERE item_id = ? FOR UPDATE NOWAIT',
      [itemId],
    );
    await m.query(
      'SELECT id FROM branch_stock WHERE item_id = ? FOR UPDATE NOWAIT',
      [itemId],
    );
  }

  private async removeLocked(
    m: EntityManager,
    id: string,
    itemId: string,
  ): Promise<PurchaseRemoval> {
    await this.lock(m, itemId);
    const { places, moves, lines, item } = await this.load(m, itemId);
    if (!places.get(CENTRAL)!.ins.some((i) => i.key === id))
      throw new NotFoundException(`Purchase ${id} not found`);
    const trace = tracePurchase(places, CENTRAL, id);

    // ── What came in ──
    const moveBy = new Map(moves.map((mv) => [mv.id, mv]));
    const lineBy = new Map(lines.map((l) => [l.id, l]));
    // A layer loses the same part of its value as the record that made it.
    const shareInto = new Map<string, number>();
    for (const p of places.values())
      for (const o of p.outs) {
        const out = trace.outs.get(o.key);
        if (out && o.to) shareInto.set(o.to.key, out.share);
      }
    let used = 0;
    for (const [key, { cut, used: gone }] of trace.ins) {
      used += gone;
      const mv = moveBy.get(key);
      if (mv) {
        const share = shareInto.get(key) ?? cut / milli(mv.quantity);
        if (gone > 0)
          await m.query(
            'INSERT INTO branch_stock_movements ' +
              '(id, branch_id, item_id, type, quantity, unit_name, total_price, note, occurred_at, created_by, created_at) ' +
              "SELECT UUID(), branch_id, item_id, 'ADJUSTMENT', ?, unit_name, ROUND(total_price * ?, 2), ?, occurred_at, created_by, created_at - INTERVAL 1 MICROSECOND " +
              'FROM branch_stock_movements WHERE id = ?',
            [gone / 1000, (share * gone) / cut, USED_NOTE, key],
          );
        await this.shrink(m, 'branch_stock_movements', key, {
          cut,
          share,
          value: 'total_price',
        });
      }
      // Taken back from outlets to central by a Stock Reset.
      if (lineBy.has(key))
        await this.shrinkLine(
          m,
          key,
          cut,
          cut / milli(lineBy.get(key)!.quantity),
          1,
        );
    }

    // ── What left ──
    const tableBy = await this.sentTables(m, itemId);
    for (const [key, { cut, share }] of trace.outs) {
      const table = tableBy.get(key);
      if (table)
        await this.shrink(m, table, key, {
          cut,
          share,
          value: table === 'kitchen_production_inputs' ? 'cost' : 'total_value',
        });
      if (lineBy.has(key)) await this.shrinkLine(m, key, cut, share, -1);
      const mv = moveBy.get(key);
      if (!mv) continue;
      if (mv.type === 'OUTLET_OUT') {
        await this.shrink(m, 'branch_stock_movements', key, {
          cut,
          share,
          value: 'total_price',
          out: true,
        });
        await this.shrink(m, 'branch_transfers', mv.branch_transfer_id!, {
          cut,
          share,
        });
      }
      if (mv.type === 'RESET' || mv.type === 'RETURN_OUT') {
        await this.shrink(m, 'branch_stock_movements', key, {
          cut,
          share,
          value: 'cost',
          out: true,
        });
        const line = lines.find(
          (l) => l.reset_id === mv.reset_id && l.branch_id === mv.branch_id,
        );
        if (line) await this.shrinkLine(m, line.id, cut, share, -1);
      }
    }

    // ── What is still there ──
    for (const [place, cut] of trace.onHand) {
      if (place === KITCHEN)
        await m.query(
          'UPDATE kitchen_stock SET quantity = quantity - ? WHERE item_id = ?',
          [cut / 1000, itemId],
        );
      else if (place !== CENTRAL)
        await m.query(
          'UPDATE branch_stock SET quantity = quantity - ? WHERE branch_id = ? AND item_id = ?',
          [cut / 1000, place, itemId],
        );
    }
    await m.query('DELETE FROM inventory_purchases WHERE id = ?', [id]);

    const names = new Map<string, string>([
      [CENTRAL, 'Central store'],
      [KITCHEN, 'Central Kitchen'],
    ]);
    const branches: { id: string; name: string }[] = await m.query(
      'SELECT id, name FROM branches',
    );
    for (const b of branches) names.set(b.id, b.name);
    return {
      item_id: itemId,
      item_name: item.name,
      unit: item.unit,
      removed: [...trace.onHand].map(([place, cut]) => ({
        place: names.get(place) ?? '',
        quantity: cut / 1000,
      })),
      used: used / 1000,
    };
  }

  // Makes a record smaller by `cut`, or deletes it when nothing is left.
  // `out`: its quantity is below zero.
  private async shrink(
    m: EntityManager,
    table: string,
    id: string,
    o: {
      cut: number;
      share: number;
      value?: 'total_price' | 'total_value' | 'cost';
      out?: boolean;
    },
  ): Promise<void> {
    const sign = o.out ? '+' : '-';
    if (o.value)
      await m.query(
        `UPDATE ${table} SET quantity = quantity ${sign} ?, ${o.value} = ROUND(${o.value} * ?, 2) WHERE id = ?`,
        [o.cut / 1000, Math.max(1 - o.share, 0), id],
      );
    else
      await m.query(
        `UPDATE ${table} SET quantity = quantity ${sign} ? WHERE id = ?`,
        [o.cut / 1000, id],
      );
    await m.query(`DELETE FROM ${table} WHERE id = ? AND quantity = 0`, [id]);
  }

  // A Stock Reset's line stays (at zero if need be): it is the reset's record.
  // `sign`: 1 = the line added stock, -1 = it took stock away.
  private async shrinkLine(
    m: EntityManager,
    id: string,
    cut: number,
    share: number,
    sign: 1 | -1,
  ): Promise<void> {
    await m.query(
      'UPDATE stock_reset_lines SET quantity = quantity - ?, before_quantity = before_quantity - ?, value = ROUND(value * ?, 2) WHERE id = ?',
      [
        (sign * cut) / 1000,
        sign === -1 ? cut / 1000 : 0,
        Math.max(1 - share, 0),
        id,
      ],
    );
  }

  // Records of the item leaving central or the kitchen: the table each is in.
  async sentTables(m: EntityManager, itemId: string) {
    const tables = [
      'inventory_transfers',
      'kitchen_receipts',
      'kitchen_transfers',
      'kitchen_production_inputs',
    ];
    const out = new Map<string, string>();
    for (const t of tables) {
      const rows: { id: string }[] = await m.query(
        `SELECT id FROM ${t} WHERE item_id = ?`,
        [itemId],
      );
      for (const r of rows) out.set(r.id, t);
    }
    return out;
  }

  // Every place's history of one item, oldest first.
  async load(m: EntityManager, itemId: string) {
    const [item]: { name: string; unit: string }[] = await m.query(
      'SELECT i.name, u.name AS unit FROM inventory_items i JOIN inventory_units u ON u.id = i.unit_id WHERE i.id = ?',
      [itemId],
    );
    const moves: Movement[] = await m.query(
      'SELECT id, branch_id, type, quantity, total_price, transfer_id, kitchen_transfer_id, branch_transfer_id, reset_id, note ' +
        'FROM branch_stock_movements WHERE item_id = ? ORDER BY created_at, id',
      [itemId],
    );
    const lines: ResetLine[] = await m.query(
      'SELECT id, reset_id, place, branch_id, quantity, value FROM stock_reset_lines WHERE item_id = ? AND active = 1',
      [itemId],
    );
    const centralIn: { id: string; quantity: string; value: string }[] =
      await m.query(
        'SELECT id, quantity, value FROM (' +
          'SELECT id, quantity, total_price AS value, created_at FROM inventory_purchases WHERE item_id = ? ' +
          'UNION ALL SELECT id, quantity, value, created_at FROM stock_reset_lines ' +
          "WHERE item_id = ? AND place = 'CENTRAL' AND active = 1 AND quantity > 0" +
          ') x ORDER BY created_at, id',
        [itemId, itemId],
      );
    const centralOut: { id: string; kind: string; quantity: string }[] =
      await m.query(
        'SELECT id, kind, quantity FROM (' +
          "SELECT id, 'transfer' AS kind, quantity, created_at FROM inventory_transfers WHERE item_id = ? " +
          "UNION ALL SELECT id, 'receipt', quantity, created_at FROM kitchen_receipts WHERE item_id = ? " +
          "UNION ALL SELECT id, 'reset', -quantity, created_at FROM stock_reset_lines " +
          "WHERE item_id = ? AND place = 'CENTRAL' AND active = 1 AND quantity < 0" +
          ') x ORDER BY created_at, id',
        [itemId, itemId, itemId],
      );
    const kitchenIn: { id: string; quantity: string; value: string | null }[] =
      await m.query(
        'SELECT id, quantity, value FROM (' +
          'SELECT id, quantity, total_value AS value, created_at FROM kitchen_receipts WHERE item_id = ? ' +
          // Final products: made there, or taken back from outlets.
          'UNION ALL SELECT id, quantity, cost, created_at FROM kitchen_productions WHERE item_id = ? ' +
          'UNION ALL SELECT id, quantity, value, created_at FROM stock_reset_lines ' +
          "WHERE item_id = ? AND place = 'KITCHEN' AND active = 1 AND quantity > 0" +
          ') x ORDER BY created_at, id',
        [itemId, itemId, itemId],
      );
    const kitchenOut: { id: string; kind: string; quantity: string }[] =
      await m.query(
        'SELECT id, kind, quantity FROM (' +
          "SELECT i.id, 'input' AS kind, i.quantity, p.created_at FROM kitchen_production_inputs i " +
          'JOIN kitchen_productions p ON p.id = i.production_id WHERE i.item_id = ? ' +
          "UNION ALL SELECT id, 'transfer', quantity, created_at FROM kitchen_transfers WHERE item_id = ? " +
          "UNION ALL SELECT id, 'reset', -quantity, created_at FROM stock_reset_lines " +
          "WHERE item_id = ? AND place = 'KITCHEN' AND active = 1 AND quantity < 0" +
          ') x ORDER BY created_at, id',
        [itemId, itemId, itemId],
      );
    const [kitchen]: { quantity: string }[] = await m.query(
      'SELECT quantity FROM kitchen_stock WHERE item_id = ?',
      [itemId],
    );
    const outlets: { branch_id: string; quantity: string }[] = await m.query(
      'SELECT branch_id, quantity FROM branch_stock WHERE item_id = ?',
      [itemId],
    );

    const layer = (key: string, qty: unknown, value: unknown): TraceIn => ({
      key,
      qty: milli(qty),
      unit:
        value === null || value === undefined ? null : num(value) / num(qty),
    });
    const arrival = (
      field: 'transfer_id' | 'kitchen_transfer_id' | 'branch_transfer_id',
      id: string | null,
    ): TraceOut['to'] => {
      const mv = id
        ? moves.find((x) => x[field] === id && num(x.quantity) > 0)
        : undefined;
      return mv ? { place: mv.branch_id, key: mv.id, offset: 0 } : undefined;
    };

    const places = new Map<string, TracePlace>();
    // Stock taken back is one line for all outlets together: at central, or in
    // the kitchen for final products. The kitchen's own returns are one line
    // at central too.
    const returnLine = new Map(
      lines
        .filter((l) => l.place !== 'OUTLET' && num(l.quantity) > 0)
        .map((l) => [
          l.reset_id,
          { id: l.id, place: l.place === 'KITCHEN' ? KITCHEN : CENTRAL },
        ]),
    );
    const cIns = centralIn.map((r) => layer(r.id, r.quantity, r.value));
    const cOuts = centralOut.map((r): TraceOut => {
      const base = { key: r.id, qty: milli(r.quantity) };
      if (r.kind === 'reset') return { ...base, kind: 'reset' };
      return {
        ...base,
        kind: 'moved',
        to:
          r.kind === 'receipt'
            ? { place: KITCHEN, key: r.id, offset: 0 }
            : arrival('transfer_id', r.id),
      };
    });
    const total = (l: { qty: number }[]) => l.reduce((s, x) => s + x.qty, 0);
    places.set(CENTRAL, {
      ins: cIns,
      outs: cOuts,
      onHand: total(cIns) - total(cOuts),
    });
    places.set(KITCHEN, {
      ins: kitchenIn.map((r) => layer(r.id, r.quantity, r.value)),
      outs: kitchenOut.map((r): TraceOut => {
        const base = { key: r.id, qty: milli(r.quantity) };
        if (r.kind === 'reset') {
          const line = lines.find((l) => l.id === r.id);
          const to = returnLine.get(line?.reset_id ?? '');
          if (!to) return { ...base, kind: 'reset' };
          return {
            ...base,
            kind: 'moved',
            to: { place: to.place, key: to.id, offset: 0 },
          };
        }
        if (r.kind === 'input') return { ...base, kind: 'used' };
        return {
          ...base,
          kind: 'moved',
          to: arrival('kitchen_transfer_id', r.id),
        };
      }),
      onHand: milli(kitchen?.quantity),
    });

    const returned = new Map<string, number>();
    const spent = new Map<string, number>();
    const have = new Map(outlets.map((o) => [o.branch_id, milli(o.quantity)]));
    // Stock at that moment, to know what was oversold. Starts with older stock
    // that has no record.
    const then = new Map<string, number>();
    for (const [id, now] of have) {
      const recorded = moves
        .filter((mv) => mv.branch_id === id)
        .reduce((s, mv) => s + milli(mv.quantity), 0);
      then.set(id, Math.max(now - recorded, 0));
    }
    for (const mv of moves) {
      let p = places.get(mv.branch_id);
      if (!p)
        places.set(
          mv.branch_id,
          (p = { ins: [], outs: [], onHand: have.get(mv.branch_id) ?? 0 }),
        );
      const q = milli(mv.quantity);
      const had = then.get(mv.branch_id) ?? 0;
      then.set(mv.branch_id, had + q);
      if (mv.type === 'ADJUSTMENT' && q > 0 && mv.note === USED_NOTE) {
        // Belongs to what was used, never to stock that is still there or
        // moved on: set off against it below.
        spent.set(mv.branch_id, (spent.get(mv.branch_id) ?? 0) + q);
        continue;
      }
      if (q > 0) {
        p.ins.push(layer(mv.id, mv.quantity, mv.total_price));
        continue;
      }
      if (q === 0) continue;
      const out: TraceOut = {
        key: mv.id,
        qty: -q,
        kind: 'used',
        short: Math.min(Math.max(-(had + q), 0), -q),
      };
      if (mv.type === 'RESET') out.kind = 'reset';
      if (mv.type === 'OUTLET_OUT') {
        out.kind = 'moved';
        out.to = arrival('branch_transfer_id', mv.branch_transfer_id);
      }
      if (mv.type === 'RETURN_OUT') {
        out.kind = 'moved';
        const line = returnLine.get(mv.reset_id ?? '');
        if (line) {
          const offset = returned.get(line.id) ?? 0;
          out.to = { place: line.place, key: line.id, offset };
          returned.set(line.id, offset - q);
        }
      }
      p.outs.push(out);
    }
    for (const [branchId, total] of spent) {
      const p = places.get(branchId)!;
      let rest = total;
      for (const o of p.outs) {
        if (o.kind !== 'used') continue;
        const less = Math.min(o.qty, rest);
        o.qty -= less;
        rest -= less;
      }
      // More than was used (an order was undone since): stock of its own.
      if (rest > 0) p.ins.unshift({ key: '', qty: rest, unit: null });
    }
    return { places, moves, lines, item };
  }
}
