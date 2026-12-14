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
import { InventoryItem } from './inventory-item.entity';

// One purchase of one item. Adds `quantity` to that item's stock. Quantity and
// total are pre-filled from the item's defaults when the form opens, and may
// be changed before saving (or edited afterwards).
@Entity('inventory_purchases')
@Index('IDX_inventory_purchases_item', ['item_id'])
@Index('IDX_inventory_purchases_purchased_at', ['purchased_at'])
@Index('IDX_inventory_purchases_invoice_no', ['invoice_no'])
export class InventoryPurchase {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 36 })
  item_id: string;

  // RESTRICT: an item with purchases cannot be deleted, only deactivated.
  @ManyToOne(() => InventoryItem, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'item_id' })
  item: InventoryItem;

  @Column({ type: 'decimal', precision: 12, scale: 3 })
  quantity: number;

  // Name of the unit at the time of purchase, so the quantity still reads
  // right if the item's unit is changed later.
  @Column({ type: 'varchar', length: 20 })
  unit_name: string;

  // What was paid for this purchase.
  @Column({ type: 'decimal', precision: 14, scale: 2 })
  total_price: number;

  // Supplier invoice no. One invoice can have many rows. Defaults to the
  // purchase date as DDMMYYYY when none is typed.
  @Column({ type: 'varchar', length: 40 })
  invoice_no: string;

  @Column({ type: 'varchar', length: 500, nullable: true })
  note: string | null;

  // When the goods were bought (may be earlier than when it was entered).
  @Column({ type: 'datetime' })
  purchased_at: Date;

  // users.id of whoever entered it.
  @Column({ type: 'varchar', length: 36, nullable: true })
  created_by: string | null;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
