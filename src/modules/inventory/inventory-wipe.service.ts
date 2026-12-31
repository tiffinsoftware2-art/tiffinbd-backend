import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, In } from 'typeorm';
import {
  InventoryWipeDto,
  WipePurchaseListDto,
} from './dto/inventory-wipe.dto';
import { InventoryPurchase } from './entities/inventory-purchase.entity';
import { InventoryService } from './inventory.service';
import {
  PurchaseDeleteService,
  PurchaseRemoval,
} from './purchase-delete.service';

type Part = 'stock' | 'recipes' | 'items';

// Tables of each part, in the order they can be deleted (a table comes before
// the ones it points to).
const TABLES: Record<Part, string[]> = {
  stock: [
    'branch_stock_movements',
    'branch_stock',
    'branch_transfers',
    'refill_requests',
    'stock_reset_lines',
    'stock_resets',
    'inventory_transfers',
    'kitchen_transfers',
    'kitchen_production_inputs',
    'kitchen_productions',
    'kitchen_receipts',
    'kitchen_stock',
    'inventory_purchases',
  ],
  recipes: [
    'menu_item_components',
    'platform_menu_item_components',
    'branch_core_items',
    'core_item_ingredients',
    'core_items',
    'kitchen_recipe_lines',
  ],
  items: ['branch_item_levels', 'inventory_items'],
};

// MySQL: lock wait timeout, deadlock, and a row added meanwhile that still
// points to (or needs) one being deleted.
const BUSY = new Set([1205, 1213, 1451, 1452]);

const r3 = (v: number): number => Math.round(v * 1000) / 1000;

export type WipeCounts = Record<string, number>;

/**
 * Deletes all inventory data (Super Admin), e.g. demo data before going live.
 * There is no undo. Never touched: orders and what they sold, customers,
 * menus, outlets, users, and the units and categories lists.
 *
 * Completed orders keep their sales, but the ingredient cost recorded with
 * the stock they used is part of the stock history, so it goes too.
 */
@Injectable()
export class InventoryWipeService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly inventory: InventoryService,
    private readonly purchaseDelete: PurchaseDeleteService,
  ) {}

  // Central's purchases to choose from, newest first.
  purchases(opts: WipePurchaseListDto) {
    return this.inventory.findPurchases({
      from: opts.from ? new Date(`${opts.from}T00:00:00+06:00`) : undefined,
      to: opts.to ? new Date(`${opts.to}T23:59:59+06:00`) : undefined,
      limit: 5000,
      maxLimit: 5000,
    });
  }

  // Deletes each purchase whatever happened to it, also taking its stock out
  // of the outlets and the kitchen (see PurchaseDeleteService). `kept` is only
  // for one that failed, e.g. its stock is being changed right now.
  async deletePurchases(ids: string[]): Promise<{
    deleted: number;
    kept: { id: string; item_name: string; message: string }[];
    // Per item: stock taken out by place, and what was already used.
    removed: PurchaseRemoval[];
  }> {
    const rows = await this.dataSource.getRepository(InventoryPurchase).find({
      where: { id: In(ids) },
      relations: { item: true },
      order: { created_at: 'DESC', id: 'DESC' },
    });
    let deleted = 0;
    const removed = new Map<string, PurchaseRemoval>();
    const kept: { id: string; item_name: string; message: string }[] = [];
    for (const p of rows) {
      try {
        const r = await this.purchaseDelete.remove(p.id);
        deleted++;
        const sum = removed.get(r.item_id);
        if (!sum) {
          removed.set(r.item_id, r);
          continue;
        }
        sum.used = r3(sum.used + r.used);
        for (const x of r.removed) {
          const same = sum.removed.find((y) => y.place === x.place);
          if (same) same.quantity = r3(same.quantity + x.quantity);
          else sum.removed.push(x);
        }
      } catch (e) {
        // One failure must not hide what was already deleted.
        kept.push({
          id: p.id,
          item_name: p.item?.name ?? '',
          message:
            e instanceof HttpException
              ? e.message
              : 'Could not be deleted right now. Try again.',
        });
      }
    }
    return { deleted, kept, removed: [...removed.values()] };
  }

  async counts(): Promise<WipeCounts> {
    const count = async (from: string): Promise<number> => {
      const [r]: { n: string }[] = await this.dataSource.query(
        `SELECT COUNT(*) AS n FROM ${from}`,
      );
      return Number(r.n);
    };
    const [
      items,
      purchases,
      transfers,
      kitchen,
      movements,
      resets,
      coreItems,
      kitchenRecipes,
      costedOrders,
    ] = await Promise.all([
      count('inventory_items'),
      count('inventory_purchases'),
      count('inventory_transfers'),
      count(
        '(SELECT id FROM kitchen_receipts UNION ALL SELECT id FROM kitchen_productions UNION ALL SELECT id FROM kitchen_transfers) k',
      ),
      count('branch_stock_movements'),
      count('stock_resets'),
      count('core_items'),
      count('(SELECT DISTINCT final_item_id FROM kitchen_recipe_lines) r'),
      count(
        "(SELECT DISTINCT order_id FROM branch_stock_movements WHERE type = 'SALE' AND order_id IS NOT NULL) o",
      ),
    ]);
    return {
      items,
      purchases,
      transfers,
      kitchen,
      movements,
      resets,
      core_items: coreItems,
      kitchen_recipes: kitchenRecipes,
      costed_orders: costedOrders,
    };
  }

  // All or nothing. Returns how many rows were deleted from each table.
  async wipe(dto: InventoryWipeDto): Promise<{ deleted: WipeCounts }> {
    const parts = (['stock', 'recipes', 'items'] as const).filter(
      (p) => dto[p],
    );
    if (!parts.length)
      throw new BadRequestException('Choose what to delete first.');
    if (dto.items && !(dto.stock && dto.recipes))
      throw new BadRequestException(
        'Items can only be deleted together with their stock history and recipes.',
      );
    try {
      return await this.dataSource.transaction(async (m) => {
        // Every stock change at central or the kitchen locks its item first.
        await m.query('SELECT id FROM inventory_items ORDER BY id FOR UPDATE');
        const deleted: WipeCounts = {};
        for (const table of parts.flatMap((p) => TABLES[p])) {
          const r: { affectedRows: number } = await m.query(
            `DELETE FROM ${table}`,
          );
          deleted[table] = r.affectedRows;
        }
        return { deleted };
      });
    } catch (e) {
      if (BUSY.has(Number((e as { errno?: number }).errno)))
        throw new ConflictException(
          'Stock is being changed by someone else right now. Nothing was deleted; try again in a moment.',
        );
      throw e;
    }
  }
}
