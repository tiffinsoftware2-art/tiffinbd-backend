import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

// What a completed order used, one row per core item per order line: the
// link order → core items → (recipe) ingredients → branch stock and cost.
// Lines that could not be linked are kept too (core_item_id null, status
// says why), so it's visible what wasn't counted.
//
// Names are snapshots: renaming a menu or core item later doesn't change an
// order's record. Written and removed only by OrderStockService.
export enum OrderCoreItemStatus {
  // Counted: its ingredients were taken from the branch's stock.
  USED = 'USED',
  // The order line matched no menu item.
  NO_MENU_MATCH = 'NO_MENU_MATCH',
  // The menu item has no "Made from" core items.
  NO_CORE_ITEMS = 'NO_CORE_ITEMS',
  // The core item has no recipe.
  NO_RECIPE = 'NO_RECIPE',
  // An ingredient of the core item hadn't been bought yet, so its recipe
  // wasn't working and nothing was taken.
  NOT_READY = 'NOT_READY',
}

@Entity('order_core_items')
@Index('IDX_order_core_items_order', ['order_id'])
@Index('IDX_order_core_items_branch', ['branch_id'])
export class OrderCoreItem {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 36 })
  order_id: string;

  @Column({ type: 'varchar', length: 36 })
  branch_id: string;

  // The order line this came from.
  @Column({ type: 'int' })
  line_index: number;

  @Column({ type: 'varchar', length: 255 })
  line_name: string;

  @Column({ type: 'decimal', precision: 12, scale: 3 })
  line_quantity: number;

  // 'menu' (website menu) or 'platform' (platform menu); null if no match.
  @Column({ type: 'varchar', length: 10, nullable: true })
  menu_kind: string | null;

  @Column({ type: 'varchar', length: 36, nullable: true })
  menu_item_id: string | null;

  @Column({ type: 'varchar', length: 36, nullable: true })
  core_item_id: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  core_item_name: string | null;

  // Core items used: per-serving quantity × the line's quantity.
  @Column({ type: 'decimal', precision: 12, scale: 3, nullable: true })
  quantity: number | null;

  // Cost of the ingredients for these core items.
  @Column({ type: 'decimal', precision: 14, scale: 2, default: 0 })
  cost: number;

  @Column({ type: 'varchar', length: 20 })
  status: OrderCoreItemStatus;

  @CreateDateColumn()
  created_at: Date;
}
