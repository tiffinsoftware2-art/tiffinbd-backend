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

// Stock moved from one outlet to another. Takes `quantity` out of the
// sending outlet (OUTLET_OUT movement) and adds it to the receiving outlet
// (OUTLET_IN movement); the business total doesn't change. Deleting the
// transfer deletes both movements (FK ON DELETE CASCADE) — the stock itself
// is put back by BranchStockService.
@Entity('branch_transfers')
@Index('IDX_branch_transfers_from', ['from_branch_id'])
@Index('IDX_branch_transfers_to', ['to_branch_id'])
@Index('IDX_branch_transfers_item', ['item_id'])
@Index('IDX_branch_transfers_transferred_at', ['transferred_at'])
export class BranchTransfer {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 36 })
  from_branch_id: string;

  @ManyToOne(() => Branch, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'from_branch_id' })
  from_branch: Branch;

  @Column({ type: 'varchar', length: 36 })
  to_branch_id: string;

  @ManyToOne(() => Branch, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'to_branch_id' })
  to_branch: Branch;

  @Column({ type: 'varchar', length: 36 })
  item_id: string;

  @ManyToOne(() => InventoryItem, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'item_id' })
  item: InventoryItem;

  @Column({ type: 'decimal', precision: 12, scale: 3 })
  quantity: number;

  @Column({ type: 'varchar', length: 20 })
  unit_name: string;

  @Column({ type: 'varchar', length: 500, nullable: true })
  note: string | null;

  @Column({ type: 'datetime' })
  transferred_at: Date;

  @Column({ type: 'varchar', length: 36, nullable: true })
  created_by: string | null;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
