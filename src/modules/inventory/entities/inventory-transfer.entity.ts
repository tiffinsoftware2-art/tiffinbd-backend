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
import { Branch } from '../../branches/entities/branch.entity';
import { InventoryItem } from './inventory-item.entity';

// Stock sent from the central inventory to one outlet (branch). It takes
// `quantity` out of central stock and adds it to that outlet's stock.
// Central stock = purchases − transfers; outlet stock = transfers to it.
@Entity('inventory_transfers')
@Index('IDX_inventory_transfers_item', ['item_id'])
@Index('IDX_inventory_transfers_branch', ['branch_id'])
@Index('IDX_inventory_transfers_transferred_at', ['transferred_at'])
export class InventoryTransfer {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 36 })
  item_id: string;

  @ManyToOne(() => InventoryItem, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'item_id' })
  item: InventoryItem;

  @Column({ type: 'varchar', length: 36 })
  branch_id: string;

  // RESTRICT: a branch that has received stock cannot be hard-deleted.
  @ManyToOne(() => Branch, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'branch_id' })
  branch: Branch;

  @Column({ type: 'decimal', precision: 12, scale: 3 })
  quantity: number;

  // Unit name at the time of the transfer (see InventoryPurchase.unit_name).
  @Column({ type: 'varchar', length: 20 })
  unit_name: string;

  // What the stock sent was worth: quantity × the price per unit used when
  // sending (the item's default price unless changed). Null for transfers
  // made before prices were recorded.
  @Column({ type: 'decimal', precision: 14, scale: 2, nullable: true })
  total_value: number | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  note: string | null;

  // When the stock was sent (may be earlier than when it was entered).
  @Column({ type: 'datetime' })
  transferred_at: Date;

  // users.id of whoever entered it.
  @Column({ type: 'varchar', length: 36, nullable: true })
  created_by: string | null;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
