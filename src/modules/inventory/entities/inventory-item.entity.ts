import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { InventoryCategory } from './inventory-category.entity';
import { InventoryUnit } from './inventory-unit.entity';

// One thing the business buys (rice, oil, chicken…). The list is kept by hand
// on the dashboard's Inventory page. There is one central inventory: items and
// stock are not split by branch.
//
// The default quantity comes from the item's unit (see InventoryUnit).
// `default_price` is the price for that default quantity (e.g. ৳350 for
// 1000 gm). Both only pre-fill the purchase form; each purchase stores its own
// quantity and total, so changing a default never changes a past purchase.
@Entity('inventory_items')
@Index('UQ_inventory_items_name', ['name'], { unique: true })
@Index('UQ_inventory_items_code', ['code'], { unique: true })
@Index('IDX_inventory_items_unit', ['unit_id'])
@Index('IDX_inventory_items_category', ['category_id'])
export class InventoryItem {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  // The item's own short code (e.g. T-0001), unique, upper case. Typed in
  // when adding the item, or the next T- number if left blank.
  @Column({ length: 20 })
  code: string;

  @Column({ length: 255 })
  name: string;

  @Column({ type: 'varchar', length: 36 })
  unit_id: string;

  // RESTRICT: a unit in use by an item cannot be deleted.
  @ManyToOne(() => InventoryUnit, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'unit_id' })
  unit: InventoryUnit;

  // The category the item is filed under. Required for every new item; null
  // only on items that existed before categories (shown as "Uncategorised").
  @Column({ type: 'varchar', length: 36, nullable: true })
  category_id: string | null;

  // RESTRICT: a category in use by an item cannot be deleted.
  @ManyToOne(() => InventoryCategory, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'category_id' })
  category: InventoryCategory | null;

  // Optional second unit with a fixed conversion, e.g. Egg (pcs): gm with
  // alt_per_base 57, meaning 1 pcs = 57 gm. Stock is still stored in `unit`;
  // the second unit only converts what people type (and shows equivalents).
  @Column({ type: 'varchar', length: 36, nullable: true })
  alt_unit_id: string | null;

  @ManyToOne(() => InventoryUnit, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'alt_unit_id' })
  alt_unit: InventoryUnit | null;

  // How many of the second unit make one of the item's own unit.
  @Column({ type: 'decimal', precision: 18, scale: 6, nullable: true })
  alt_per_base: number | null;

  // This item's own default quantity. Null = use the unit's default quantity
  // (see itemDefaultQty in unit-cost.util.ts).
  @Column({ type: 'decimal', precision: 12, scale: 3, nullable: true })
  default_quantity: number | null;

  // Price for the default quantity.
  @Column({ type: 'decimal', precision: 10, scale: 2, default: 0 })
  default_price: number;

  // RAW: bought by the central store. FINAL: made in the Central Kitchen (D)
  // from raw materials with a kitchen recipe (KitchenRecipeLine); never
  // bought, only made in D and sent from D to outlets.
  @Column({ type: 'varchar', length: 10, default: 'RAW' })
  kind: 'RAW' | 'FINAL';

  // FINAL only: how much one batch of the kitchen recipe makes (in this
  // item's unit).
  @Column({ type: 'decimal', precision: 12, scale: 3, nullable: true })
  yield_quantity: number | null;

  // Central store reorder level (ROL): when central's own stock is at or
  // below this, the item shows on the Reorder report. Null = not tracked.
  @Column({ type: 'decimal', precision: 12, scale: 3, nullable: true })
  reorder_level: number | null;

  // Central store reorder quantity (ROQ): how much to buy when it's low.
  @Column({ type: 'decimal', precision: 12, scale: 3, nullable: true })
  reorder_quantity: number | null;

  // Inactive items stay in the list (and keep their history) but cannot be
  // picked for a new purchase. Used instead of deleting an item that already
  // has purchases.
  @Column({ default: true })
  is_active: boolean;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
