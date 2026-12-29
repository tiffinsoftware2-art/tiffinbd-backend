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

// An outlet's minimum for one item (its reorder level). At or below it the
// item is "low" at that outlet and can be refilled. `reorder_quantity` is
// how much to ask for (ROQ); if empty, enough to get back to the minimum.
@Entity('branch_item_levels')
@Index('UQ_branch_item_levels_branch_item', ['branch_id', 'item_id'], {
  unique: true,
})
@Index('IDX_branch_item_levels_item', ['item_id'])
export class BranchItemLevel {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 36 })
  branch_id: string;

  @ManyToOne(() => Branch, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'branch_id' })
  branch: Branch;

  @Column({ type: 'varchar', length: 36 })
  item_id: string;

  @ManyToOne(() => InventoryItem, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'item_id' })
  item: InventoryItem;

  @Column({ type: 'decimal', precision: 12, scale: 3 })
  min_quantity: number;

  @Column({ type: 'decimal', precision: 12, scale: 3, nullable: true })
  reorder_quantity: number | null;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}

export type RefillSource = 'CENTRAL' | 'KITCHEN';
export type RefillStatus = 'PENDING' | 'FULFILLED' | 'REJECTED' | 'CANCELLED';

// An outlet asking for more of an item. Raw items are asked of the central
// store or the Central Kitchen, final products of the Central Kitchen.
// Fulfilling it sends the stock (a normal transfer); it can also be rejected
// or cancelled.
@Entity('refill_requests')
@Index('IDX_refill_requests_branch', ['branch_id'])
@Index('IDX_refill_requests_status', ['status'])
@Index('IDX_refill_requests_item', ['item_id'])
export class RefillRequest {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 36 })
  branch_id: string;

  @ManyToOne(() => Branch, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'branch_id' })
  branch: Branch;

  @Column({ type: 'varchar', length: 36 })
  item_id: string;

  @ManyToOne(() => InventoryItem, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'item_id' })
  item: InventoryItem;

  @Column({ type: 'decimal', precision: 12, scale: 3 })
  quantity: number;

  @Column({ type: 'varchar', length: 20 })
  unit_name: string;

  @Column({ type: 'varchar', length: 10 })
  source: RefillSource;

  @Column({ type: 'varchar', length: 12, default: 'PENDING' })
  status: RefillStatus;

  @Column({ type: 'varchar', length: 500, nullable: true })
  note: string | null;

  // How much was actually sent (may differ from what was asked).
  @Column({ type: 'decimal', precision: 12, scale: 3, nullable: true })
  fulfilled_quantity: number | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  response_note: string | null;

  @Column({ type: 'varchar', length: 36, nullable: true })
  requested_by: string | null;

  @Column({ type: 'varchar', length: 36, nullable: true })
  handled_by: string | null;

  @Column({ type: 'datetime', nullable: true })
  handled_at: Date | null;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
