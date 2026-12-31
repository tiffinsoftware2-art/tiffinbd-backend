import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, In } from 'typeorm';
import { BranchStockService } from '../inventory/branch-stock.service';
import { unitCosts } from '../inventory/unit-cost.util';
import { branchTakeCost } from '../inventory/fifo.util';
import {
  BranchStockMovement,
  BranchStockMovementType,
} from '../inventory/entities/branch-stock-movement.entity';
import { InventoryItem } from '../inventory/entities/inventory-item.entity';
import { Branch } from '../branches/entities/branch.entity';
import { MenuItem } from '../menu/entities/menu-item.entity';
import { Order, OrderSource } from '../orders/entities/order.entity';
import { PlatformMenuItem } from '../platform-menu/entities/platform-menu-item.entity';
import { CoreItemIngredient } from './entities/core-item-ingredient.entity';
import { CoreItem } from './entities/core-item.entity';
import { MenuItemComponent } from './entities/menu-item-component.entity';
import {
  OrderCoreItem,
  OrderCoreItemStatus,
} from './entities/order-core-item.entity';
import { PlatformMenuItemComponent } from './entities/platform-menu-item-component.entity';
import { normName } from './menu-name.util';
import { outletStock, shortItemIds } from './recipe-ready.util';

const num = (v: unknown): number =>
  v === null || v === undefined ? 0 : Number(v);
const milli = (v: number): number => Math.round(v * 1000);
const money = (v: number): number => Math.round(v * 100) / 100;

// Takeaway orders never touch stock.
const NO_STOCK_SOURCES = new Set<string>([OrderSource.TIFFIN_TAKEAWAY]);
// Sources with their own menu (matched to it by item name).
const PLATFORM_SOURCES = new Set<string>([
  OrderSource.FOODPANDA,
  OrderSource.PATHAO,
  OrderSource.FOODIE,
  OrderSource.PHYSICAL_STORE,
  OrderSource.STAFF,
]);

export interface OrderUsageRow {
  order_id: string;
  // The order number people see (external id).
  order_ref: string;
  source: string;
  branch_id: string;
  branch_name: string;
  // When its stock was taken (= when it was completed).
  at: Date | null;
  cost: number;
  core_items: { name: string; quantity: number }[];
  ingredients: { name: string; unit: string; quantity: number; cost: number }[];
  // Order lines that couldn't be linked to core items.
  not_counted: string[];
}

export interface OrderStockView {
  order_id: string;
  counted: boolean;
  total_cost: number;
  core_items: {
    line_name: string;
    line_quantity: number;
    core_item_name: string | null;
    quantity: number | null;
    cost: number;
    status: OrderCoreItemStatus;
  }[];
  ingredients: {
    item_id: string;
    item_name: string;
    unit: string;
    quantity: number;
    cost: number;
  }[];
}

type MatchedLine = {
  index: number;
  name: string;
  quantity: number;
  menuKind: 'menu' | 'platform' | null;
  menuItemId: string | null;
  // core item id → servings per one of this line
  parts: { coreItemId: string; perOne: number }[];
};

// A completed order takes its ingredients from its branch's stock:
//   order line → menu item → its core items (× quantity) → each core item's
//   recipe → inventory items, deducted from the branch (SALE movements, which
//   may go below zero), costed at each item's average purchase price.
// What was used is written to order_core_items, so the chain order → core
// items → stock → cost can be followed. Undoing (un-complete / archive) puts
// it all back.
@Injectable()
export class OrderStockService {
  private readonly logger = new Logger(OrderStockService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly stock: BranchStockService,
  ) {}

  // Called when an order is completed (or a completed order is un-archived).
  // Does nothing for takeaway orders, orders with no branch, or orders
  // already counted.
  async consume(orderId: string, userId: string | null): Promise<void> {
    await this.dataSource.transaction(async (m) => {
      const order = await m.getRepository(Order).findOneBy({ id: orderId });
      if (!order || !order.branchId || order.archivedAt) return;
      if (NO_STOCK_SOURCES.has(order.source)) return;
      const already = await m
        .getRepository(OrderCoreItem)
        .existsBy({ order_id: orderId });
      if (already) return;

      const lines = await this.matchLines(m, order);
      const coreIds = [
        ...new Set(lines.flatMap((l) => l.parts.map((p) => p.coreItemId))),
      ];
      const cores = coreIds.length
        ? await m.getRepository(CoreItem).findBy({ id: In(coreIds) })
        : [];
      const coreName = new Map(cores.map((c) => [c.id, c.name]));
      const recipe = coreIds.length
        ? await m
            .getRepository(CoreItemIngredient)
            .findBy({ core_item_id: In(coreIds) })
        : [];
      const recipeBy = new Map<string, CoreItemIngredient[]>();
      for (const r of recipe) {
        const list = recipeBy.get(r.core_item_id) ?? [];
        list.push(r);
        recipeBy.set(r.core_item_id, list);
      }

      // Core items this outlet doesn't have the stock for are paused: they take
      // nothing. Each is checked against the stock before this order.
      const stock = await outletStock(
        m,
        [order.branchId],
        [...new Set(recipe.map((r) => r.item_id))],
      );
      const have = stock.get(order.branchId) ?? new Map<string, number>();
      const paused = new Set(
        [...recipeBy]
          .filter(([, list]) => shortItemIds(list, have).length > 0)
          .map(([id]) => id),
      );

      // Total of each ingredient the order needs.
      const need = new Map<string, number>();
      for (const l of lines)
        for (const p of l.parts) {
          if (paused.has(p.coreItemId)) continue;
          for (const r of recipeBy.get(p.coreItemId) ?? [])
            need.set(
              r.item_id,
              (need.get(r.item_id) ?? 0) +
                num(r.quantity) * p.perOne * l.quantity,
            );
        }

      const unitCost = await this.unitCosts(m, [...need.keys()]);
      const items = need.size
        ? await m.getRepository(InventoryItem).find({
            where: { id: In([...need.keys()]) },
            relations: { unit: true },
          })
        : [];
      const itemBy = new Map(items.map((i) => [i.id, i]));

      // Take the ingredients from the branch.
      const now = new Date();
      const mvRepo = m.getRepository(BranchStockMovement);
      for (const [itemId, qtyRaw] of need) {
        const qty = milli(qtyRaw) / 1000;
        if (qty <= 0) continue;
        // FIFO: the ingredient is worth what the oldest stock at this outlet
        // was bought for. Costed before the stock row changes.
        const fifo = await branchTakeCost(m, order.branchId, itemId, qty);
        unitCost.set(itemId, fifo / qty);
        await this.stock.changeForSale(m, order.branchId, itemId, -qty);
        await mvRepo.save(
          mvRepo.create({
            branch_id: order.branchId,
            item_id: itemId,
            type: BranchStockMovementType.SALE,
            quantity: -qty,
            unit_name: itemBy.get(itemId)?.unit?.name ?? '',
            total_price: null,
            note: `Order ${order.externalId}`,
            transfer_id: null,
            order_id: order.id,
            cost: money(fifo),
            occurred_at: now,
            created_by: userId,
          }),
        );
      }

      // Record what the order used (and what couldn't be linked).
      const ociRepo = m.getRepository(OrderCoreItem);
      const rows: OrderCoreItem[] = [];
      for (const l of lines) {
        const base = {
          order_id: order.id,
          branch_id: order.branchId,
          line_index: l.index,
          line_name: l.name.slice(0, 255),
          line_quantity: l.quantity,
          menu_kind: l.menuKind,
          menu_item_id: l.menuItemId,
        };
        if (!l.menuItemId) {
          rows.push(
            ociRepo.create({
              ...base,
              core_item_id: null,
              core_item_name: null,
              quantity: null,
              cost: 0,
              status: OrderCoreItemStatus.NO_MENU_MATCH,
            }),
          );
          continue;
        }
        if (l.parts.length === 0) {
          rows.push(
            ociRepo.create({
              ...base,
              core_item_id: null,
              core_item_name: null,
              quantity: null,
              cost: 0,
              status: OrderCoreItemStatus.NO_CORE_ITEMS,
            }),
          );
          continue;
        }
        for (const p of l.parts) {
          const used = milli(p.perOne * l.quantity) / 1000;
          const ingredients = recipeBy.get(p.coreItemId) ?? [];
          const notReady = paused.has(p.coreItemId);
          const cost = notReady
            ? 0
            : ingredients.reduce(
                (sum, r) =>
                  sum + num(r.quantity) * used * (unitCost.get(r.item_id) ?? 0),
                0,
              );
          rows.push(
            ociRepo.create({
              ...base,
              core_item_id: p.coreItemId,
              core_item_name: coreName.get(p.coreItemId) ?? null,
              quantity: used,
              cost: money(cost),
              status: notReady
                ? OrderCoreItemStatus.NOT_READY
                : ingredients.length
                  ? OrderCoreItemStatus.USED
                  : OrderCoreItemStatus.NO_RECIPE,
            }),
          );
        }
      }
      if (rows.length) await ociRepo.save(rows);
    });
  }

  // Called when a completed order is un-completed or archived: puts the stock
  // back and clears the record.
  async restore(orderId: string): Promise<void> {
    await this.dataSource.transaction(async (m) => {
      const mvRepo = m.getRepository(BranchStockMovement);
      const moves = await mvRepo.findBy({
        order_id: orderId,
        type: BranchStockMovementType.SALE,
      });
      for (const mv of moves)
        await this.stock.changeForSale(
          m,
          mv.branch_id,
          mv.item_id,
          -num(mv.quantity),
        );
      if (moves.length) await mvRepo.remove(moves);
      await m.getRepository(OrderCoreItem).delete({ order_id: orderId });
    });
  }

  // Safe wrappers for the order flow: stock bookkeeping must never stop an
  // order from being completed / archived. Failures are logged.
  async consumeSafely(orderId: string, userId: string | null): Promise<void> {
    try {
      await this.consume(orderId, userId);
    } catch (e) {
      this.logger.error(
        `Could not take stock for order ${orderId}: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  async restoreSafely(orderId: string): Promise<void> {
    try {
      await this.restore(orderId);
    } catch (e) {
      this.logger.error(
        `Could not put back stock for order ${orderId}: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  // Completed orders that took stock, newest first: which outlet, which
  // order, what core items and ingredients, and the cost. `branchIds` null =
  // every branch.
  async list(opts: {
    branchIds: string[] | null;
    from?: Date;
    to?: Date;
    limit?: number;
  }): Promise<{
    orders: OrderUsageRow[];
    total_cost: number;
    order_count: number;
  }> {
    const limit = Math.min(Math.max(opts.limit ?? 200, 1), 500);
    const qb = this.dataSource
      .getRepository(OrderCoreItem)
      .createQueryBuilder('oci')
      .select('oci.order_id', 'order_id')
      .addSelect('MIN(oci.created_at)', 'at')
      .groupBy('oci.order_id');
    if (opts.branchIds)
      qb.where('oci.branch_id IN (:...b)', { b: opts.branchIds });
    if (opts.from) qb.andWhere('oci.created_at >= :from', { from: opts.from });
    if (opts.to) qb.andWhere('oci.created_at <= :to', { to: opts.to });
    const all: { order_id: string; at: Date }[] = await qb
      .orderBy('at', 'DESC')
      .getRawMany();
    const ids = all.slice(0, limit).map((r) => r.order_id);

    // Totals cover the whole filter, not just the rows shown.
    let totalCost = 0;
    if (all.length) {
      const t: { c: string | null } | undefined = await this.dataSource
        .getRepository(BranchStockMovement)
        .createQueryBuilder('mv')
        .select('SUM(mv.cost)', 'c')
        .where('mv.type = :t AND mv.order_id IN (:...ids)', {
          t: BranchStockMovementType.SALE,
          ids: all.map((r) => r.order_id),
        })
        .getRawOne();
      totalCost = money(num(t?.c));
    }
    if (ids.length === 0)
      return { orders: [], total_cost: totalCost, order_count: all.length };

    const [orders, rows, moves] = await Promise.all([
      this.dataSource.getRepository(Order).find({
        where: { id: In(ids) },
        select: { id: true, externalId: true, source: true, branchId: true },
      }),
      this.dataSource
        .getRepository(OrderCoreItem)
        .find({ where: { order_id: In(ids) }, order: { line_index: 'ASC' } }),
      this.dataSource.getRepository(BranchStockMovement).find({
        where: { order_id: In(ids), type: BranchStockMovementType.SALE },
        relations: { item: true, branch: true },
      }),
    ]);
    const branchNames = new Map<string, string>();
    for (const mv of moves)
      if (mv.branch) branchNames.set(mv.branch_id, mv.branch.name);
    const missingBranches = [
      ...new Set(
        rows.map((r) => r.branch_id).filter((b) => !branchNames.has(b)),
      ),
    ];
    if (missingBranches.length) {
      const bs = await this.dataSource
        .getRepository(Branch)
        .findBy({ id: In(missingBranches) });
      for (const b of bs) branchNames.set(b.id, b.name);
    }
    const orderBy = new Map(orders.map((o) => [o.id, o]));
    const atBy = new Map(all.map((r) => [r.order_id, r.at]));

    return {
      order_count: all.length,
      total_cost: totalCost,
      orders: ids.map((id) => {
        const o = orderBy.get(id);
        const mine = rows.filter((r) => r.order_id === id);
        const myMoves = moves.filter((mv) => mv.order_id === id);
        const branchId = mine[0]?.branch_id ?? '';
        return {
          order_id: id,
          order_ref: o?.externalId ?? id,
          source: o?.source ?? '',
          branch_id: branchId,
          branch_name: branchNames.get(branchId) ?? '',
          at: atBy.get(id) ?? null,
          cost: money(myMoves.reduce((s, mv) => s + num(mv.cost), 0)),
          core_items: mine
            .filter((r) => r.status === OrderCoreItemStatus.USED)
            .map((r) => ({
              name: r.core_item_name ?? '',
              quantity: num(r.quantity),
            })),
          ingredients: myMoves
            .map((mv) => ({
              name: mv.item?.name ?? '',
              unit: mv.unit_name,
              quantity: -num(mv.quantity),
              cost: num(mv.cost),
            }))
            .sort((x, y) => x.name.localeCompare(y.name)),
          not_counted: mine
            .filter((r) => r.status !== OrderCoreItemStatus.USED)
            .map((r) => r.line_name),
        };
      }),
    };
  }

  // What one order used, for showing it.
  async forOrder(orderId: string): Promise<OrderStockView> {
    const rows = await this.dataSource
      .getRepository(OrderCoreItem)
      .find({ where: { order_id: orderId }, order: { line_index: 'ASC' } });
    const moves = await this.dataSource
      .getRepository(BranchStockMovement)
      .find({
        where: { order_id: orderId, type: BranchStockMovementType.SALE },
        relations: { item: true },
      });
    return {
      order_id: orderId,
      counted: rows.length > 0,
      total_cost: money(moves.reduce((s, mv) => s + num(mv.cost), 0)),
      core_items: rows.map((r) => ({
        line_name: r.line_name,
        line_quantity: num(r.line_quantity),
        core_item_name: r.core_item_name,
        quantity: r.quantity === null ? null : num(r.quantity),
        cost: num(r.cost),
        status: r.status,
      })),
      ingredients: moves
        .map((mv) => ({
          item_id: mv.item_id,
          item_name: mv.item?.name ?? '',
          unit: mv.unit_name,
          quantity: -num(mv.quantity),
          cost: num(mv.cost),
        }))
        .sort((a, b) => a.item_name.localeCompare(b.item_name)),
    };
  }

  // ── Helpers ──────────────────────────────────────────────────────────────

  // Each order line → its menu item and that item's core items.
  // Platform orders use that platform's menu. A line that isn't on it uses the
  // website menu: Manual Order Entry offers the website menu for a platform
  // that has no menu of its own yet.
  private async matchLines(
    m: EntityManager,
    order: Order,
  ): Promise<MatchedLine[]> {
    const items = Array.isArray(order.items) ? order.items : [];
    const lines: MatchedLine[] = items.map((it, index) => ({
      index,
      name: String(it?.name ?? ''),
      quantity: num(it?.quantity) || 1,
      menuKind: null,
      menuItemId: null,
      parts: [],
    }));
    if (lines.length === 0) return lines;

    // Platform names are unique per platform. If every item of a platform is
    // switched off, Manual Order Entry offers the website menu, so that is
    // looked at first and the switched-off items only after it.
    const platformMenu = PLATFORM_SOURCES.has(order.source)
      ? await m.getRepository(PlatformMenuItem).findBy({
          platform: order.source as unknown as PlatformMenuItem['platform'],
        })
      : [];
    const matchPlatform = () => {
      const byName = new Map(platformMenu.map((p) => [normName(p.name), p.id]));
      for (const l of lines) {
        if (l.menuItemId) continue;
        const id = byName.get(normName(l.name));
        if (id) {
          l.menuKind = 'platform';
          l.menuItemId = id;
        }
      }
    };
    if (platformMenu.some((p) => p.is_active)) matchPlatform();

    // Website menu: website orders by item id (then name); WhatsApp / phone /
    // other manual orders, and platform lines not matched above, by name.
    if (lines.some((l) => !l.menuItemId)) {
      const menu = await m.getRepository(MenuItem).find();
      const byExt = new Map(menu.map((mi) => [mi.external_id, mi.id]));
      // Which items have core items: decides between items sharing a name.
      const made = new Set(
        (
          await m
            .getRepository(MenuItemComponent)
            .find({ select: { menu_item_id: true } })
        ).map((c) => c.menu_item_id),
      );
      lines.forEach((l, i) => {
        if (l.menuItemId) return;
        const ext = items[i]?.externalItemId;
        let id = ext ? byExt.get(ext) : undefined;
        if (!id) {
          // Same name: the one at the price on the order, then one that has
          // core items.
          const score = (mi: MenuItem) =>
            (money(num(mi.price)) === money(num(items[i]?.price)) ? 2 : 0) +
            (made.has(mi.id) ? 1 : 0);
          id = menu
            .filter((mi) => normName(mi.name) === normName(l.name))
            .sort((x, y) => score(y) - score(x))[0]?.id;
        }
        if (id) {
          l.menuKind = 'menu';
          l.menuItemId = id;
        }
      });
    }
    matchPlatform();

    const idsOf = (kind: 'menu' | 'platform') => [
      ...new Set(
        lines
          .filter((l) => l.menuKind === kind)
          .map((l) => l.menuItemId as string),
      ),
    ];
    const websiteIds = idsOf('menu');
    const platformIds = idsOf('platform');
    const websiteParts = websiteIds.length
      ? await m
          .getRepository(MenuItemComponent)
          .findBy({ menu_item_id: In(websiteIds) })
      : [];
    const platformParts = platformIds.length
      ? await m
          .getRepository(PlatformMenuItemComponent)
          .findBy({ platform_menu_item_id: In(platformIds) })
      : [];
    for (const l of lines) {
      const comps: { core_item_id: string; quantity: number }[] =
        l.menuKind === 'platform'
          ? platformParts.filter(
              (c) => c.platform_menu_item_id === l.menuItemId,
            )
          : websiteParts.filter((c) => c.menu_item_id === l.menuItemId);
      l.parts = comps.map((c) => ({
        coreItemId: c.core_item_id,
        perOne: num(c.quantity),
      }));
    }
    return lines;
  }

  // Price of one unit of each inventory item (shared rule: average purchase
  // or production cost, else default price).
  private unitCosts(
    m: EntityManager,
    itemIds: string[],
  ): Promise<Map<string, number>> {
    return unitCosts(m, itemIds);
  }
}
