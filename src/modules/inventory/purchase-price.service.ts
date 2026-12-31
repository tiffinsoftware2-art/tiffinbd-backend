import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { PurchaseDeleteService } from './purchase-delete.service';
import { repriceLayer } from './purchase-trace.util';
import { unitCosts } from './unit-cost.util';

const num = (v: unknown): number =>
  v === null || v === undefined ? 0 : Number(v);
const money = (v: number): number => Math.round(v * 100) / 100;

export interface MissingPrice {
  id: string;
  item_id: string;
  item_code: string;
  item_name: string;
  unit: string;
  quantity: number;
  invoice_no: string | null;
  purchased_at: Date;
  // Central, or the outlet that bought it itself.
  bought_by: string;
}

/**
 * Purchases saved without a price (total 0), and giving them one later.
 *
 * What an order cost is saved when it is completed, so stock without a price
 * was sold at a cost of 0. Giving the purchase its price follows that stock
 * everywhere it went (deliveries, the Central Kitchen and what it made, other
 * outlets, resets) and corrects those values and the orders' costs too.
 */
@Injectable()
export class PurchasePriceService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly history: PurchaseDeleteService,
  ) {}

  async missing(): Promise<MissingPrice[]> {
    const rows: (Omit<MissingPrice, 'quantity'> & { quantity: string })[] =
      await this.dataSource.query(
        'SELECT p.id, p.item_id, i.code AS item_code, i.name AS item_name, p.unit_name AS unit, ' +
          "p.quantity, p.invoice_no, p.purchased_at, 'Central' AS bought_by " +
          'FROM inventory_purchases p JOIN inventory_items i ON i.id = p.item_id WHERE p.total_price <= 0 ' +
          'UNION ALL SELECT mv.id, mv.item_id, i.code, i.name, mv.unit_name, ' +
          'mv.quantity, mv.invoice_no, mv.occurred_at, b.name ' +
          'FROM branch_stock_movements mv JOIN inventory_items i ON i.id = mv.item_id ' +
          'JOIN branches b ON b.id = mv.branch_id ' +
          "WHERE mv.type = 'PURCHASE' AND COALESCE(mv.total_price, 0) <= 0 " +
          'ORDER BY item_name, purchased_at',
      );
    return rows.map((r) => ({ ...r, quantity: num(r.quantity) }));
  }

  // Only for a purchase that has no price yet; `id` may be central's or an
  // outlet's own.
  async setPrice(id: string, total: number): Promise<{ priced: true }> {
    return this.history.whenFree(async (m) => {
      const [p]: { item_id: string; branch_id: string | null }[] =
        await m.query(
          'SELECT item_id, NULL AS branch_id FROM inventory_purchases WHERE id = ? ' +
            "UNION ALL SELECT item_id, branch_id FROM branch_stock_movements WHERE id = ? AND type = 'PURCHASE'",
          [id, id],
        );
      if (!p) throw new NotFoundException('This purchase no longer exists.');
      await this.history.lock(m, p.item_id);
      const table = p.branch_id
        ? 'branch_stock_movements'
        : 'inventory_purchases';
      const [now]: { total_price: string | null; quantity: string }[] =
        await m.query(
          `SELECT total_price, quantity FROM ${table} WHERE id = ? FOR UPDATE`,
          [id],
        );
      if (!now) throw new NotFoundException('This purchase no longer exists.');
      if (num(now.total_price) > 0)
        throw new BadRequestException('This purchase already has a price.');
      await m.query(`UPDATE ${table} SET total_price = ? WHERE id = ?`, [
        total,
        id,
      ]);
      await this.spread(m, p.item_id, id, total / num(now.quantity));
      return { priced: true as const };
    }, 'The price was not saved');
  }

  // Carries a layer's new price per unit to everything made from it. The
  // item's rows must be locked (PurchaseDeleteService.lock).
  async spread(
    m: EntityManager,
    itemId: string,
    layerId: string,
    unit: number,
  ): Promise<void> {
    const { places, moves, lines } = await this.history.load(m, itemId);
    const fallback = (await unitCosts(m, [itemId])).get(itemId) ?? 0;
    const r = repriceLayer(places, layerId, unit, fallback);
    const moveBy = new Map(moves.map((mv) => [mv.id, mv]));
    const lineIds = new Set(lines.map((l) => l.id));
    const set = (table: string, column: string, id: string, v: number) =>
      m.query(`UPDATE ${table} SET ${column} = ? WHERE id = ?`, [money(v), id]);

    // Stock that arrived somewhere.
    for (const [key, value] of r.ins) {
      if (key === layerId) continue;
      if (moveBy.has(key))
        await set('branch_stock_movements', 'total_price', key, value);
      if (lineIds.has(key)) await set('stock_reset_lines', 'value', key, value);
    }

    // Stock that left.
    const tableBy = await this.history.sentTables(m, itemId);
    const cooked: string[] = [];
    for (const [key, { qty, value, change }] of r.outs) {
      const table = tableBy.get(key);
      if (table === 'kitchen_production_inputs') {
        await set(table, 'cost', key, value);
        cooked.push(key);
      } else if (table) await set(table, 'total_value', key, value);
      if (lineIds.has(key)) await set('stock_reset_lines', 'value', key, value);
      const mv = moveBy.get(key);
      if (!mv) continue;
      if (mv.type === 'OUTLET_OUT')
        await set('branch_stock_movements', 'total_price', key, value);
      if (mv.type === 'RESET' || mv.type === 'RETURN_OUT') {
        await set('branch_stock_movements', 'cost', key, value);
        const line = lines.find(
          (l) => l.reset_id === mv.reset_id && l.branch_id === mv.branch_id,
        );
        if (line) await set('stock_reset_lines', 'value', line.id, value);
      }
      if (['SALE', 'USAGE', 'ADJUSTMENT'].includes(mv.type)) {
        // Part of it came from a purchase deleted since: keep that part's cost.
        const whole = qty === Math.round(-num(mv.quantity) * 1000);
        await this.usedCost(m, key, itemId, whole ? value : null, change);
      }
    }
    if (cooked.length) await this.spreadCooked(m, cooked);
  }

  // What the kitchen made from it costs more too, wherever that went.
  private async spreadCooked(m: EntityManager, inputIds: string[]) {
    const made: { id: string; item_id: string; quantity: string }[] =
      await m.query(
        'SELECT id, item_id, quantity FROM kitchen_productions WHERE id IN ' +
          '(SELECT production_id FROM kitchen_production_inputs WHERE id IN (?)) ORDER BY item_id, created_at, id',
        [inputIds],
      );
    for (const itemId of new Set(made.map((p) => p.item_id)))
      await this.history.lock(m, itemId);
    for (const p of made) {
      const [{ cost }]: { cost: string }[] = await m.query(
        'SELECT SUM(cost) AS cost FROM kitchen_production_inputs WHERE production_id = ?',
        [p.id],
      );
      await m.query('UPDATE kitchen_productions SET cost = ? WHERE id = ?', [
        cost,
        p.id,
      ]);
      await this.spread(m, p.item_id, p.id, num(cost) / num(p.quantity));
    }
  }

  // What used stock cost; for an order, also the dishes that used it.
  private async usedCost(
    m: EntityManager,
    movementId: string,
    itemId: string,
    value: number | null,
    change: number,
  ) {
    const [mv]: { order_id: string | null; cost: string | null }[] =
      await m.query(
        'SELECT order_id, cost FROM branch_stock_movements WHERE id = ?',
        [movementId],
      );
    // Not recorded for this one (older data, stock counts).
    if (mv.cost === null) return;
    const next = money(value ?? num(mv.cost) + change);
    const diff = next - num(mv.cost);
    await m.query('UPDATE branch_stock_movements SET cost = ? WHERE id = ?', [
      next,
      movementId,
    ]);
    if (!mv.order_id || diff === 0) return;
    const dishes: { id: string; used: string }[] = await m.query(
      'SELECT o.id, o.quantity * r.quantity AS used FROM order_core_items o ' +
        'JOIN core_item_ingredients r ON r.core_item_id = o.core_item_id AND r.item_id = ? ' +
        "WHERE o.order_id = ? AND o.status = 'USED'",
      [itemId, mv.order_id],
    );
    const all = dishes.reduce((s, d) => s + num(d.used), 0);
    for (const d of dishes)
      if (all > 0)
        await m.query(
          'UPDATE order_core_items SET cost = GREATEST(ROUND(cost + ?, 2), 0) WHERE id = ?',
          [(diff * num(d.used)) / all, d.id],
        );
  }
}
