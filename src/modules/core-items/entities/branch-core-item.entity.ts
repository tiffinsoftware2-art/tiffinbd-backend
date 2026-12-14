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
import { CoreItem } from './core-item.entity';

// A core item a branch makes. Its stock status (how many the branch can make
// from its own stock, and what's missing or low) is worked out from the core
// item's recipe and the branch's stock (BranchCoreItemsService).
@Entity('branch_core_items')
@Index('UQ_branch_core_items_branch_core', ['branch_id', 'core_item_id'], {
  unique: true,
})
@Index('IDX_branch_core_items_core', ['core_item_id'])
export class BranchCoreItem {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 36 })
  branch_id: string;

  @ManyToOne(() => Branch, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'branch_id' })
  branch: Branch;

  @Column({ type: 'varchar', length: 36 })
  core_item_id: string;

  // RESTRICT: a core item assigned to a branch cannot be deleted.
  @ManyToOne(() => CoreItem, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'core_item_id' })
  core_item: CoreItem;

  // "Low" when the branch can make fewer than this many.
  @Column({ type: 'decimal', precision: 10, scale: 3, default: 10 })
  min_quantity: number;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
