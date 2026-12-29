import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Branch } from '../../branches/entities/branch.entity';
import { InventoryItem } from './inventory-item.entity';
import { InventoryTransfer } from './inventory-transfer.entity';

// Why a branch's stock changed.
//   TRANSFER_IN - received from central (made by an inventory transfer)
//   KITCHEN_IN  - received from the Central Kitchen (made by a KitchenTransfer)
//   OUTLET_IN   - received from another outlet (made by a BranchTransfer)
//   OUTLET_OUT  - sent to another outlet (made by a BranchTransfer)
//   PURCHASE    - the branch bought it itself
//   USAGE       - used up (recipes / cooking)
//   ADJUSTMENT  - a stock count corrected the number
//   SALE        - used by a completed order (made automatically; see
//                 OrderStockService). May take stock below zero.
//   RESET       - the Super Admin set the stock to zero (Stock Reset)
//   RETURN_OUT  - the Super Admin took it back to central (Stock Reset)
export enum BranchStockMovementType {
  TRANSFER_IN = 'TRANSFER_IN',
  KITCHEN_IN = 'KITCHEN_IN',
  OUTLET_IN = 'OUTLET_IN',
  OUTLET_OUT = 'OUTLET_OUT',
  PURCHASE = 'PURCHASE',
  USAGE = 'USAGE',
  ADJUSTMENT = 'ADJUSTMENT',
  SALE = 'SALE',
  RESET = 'RESET',
  RETURN_OUT = 'RETURN_OUT',
}

@Entity('branch_stock_movements')
@Index('IDX_branch_stock_movements_branch_item', ['branch_id', 'item_id'])
@Index('IDX_branch_stock_movements_occurred_at', ['occurred_at'])
@Index('UQ_branch_stock_movements_transfer', ['transfer_id'], { unique: true })
@Index('IDX_branch_stock_movements_order', ['order_id'])
@Index('IDX_branch_stock_movements_reset', ['reset_id'])
@Index('IDX_branch_stock_movements_invoice_no', ['invoice_no'])
@Index('IDX_branch_stock_movements_branch_transfer', ['branch_transfer_id'])
@Index('UQ_branch_stock_movements_kitchen_transfer', ['kitchen_transfer_id'], {
  unique: true,
})
export class BranchStockMovement {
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

  @Column({ type: 'varchar', length: 20 })
  type: BranchStockMovementType;

  // Signed change to the branch's stock: + for TRANSFER_IN / PURCHASE,
  // − for USAGE, either way for ADJUSTMENT.
  @Column({ type: 'decimal', precision: 12, scale: 3 })
  quantity: number;

  // Unit name at the time (see InventoryPurchase.unit_name).
  @Column({ type: 'varchar', length: 20 })
  unit_name: string;

  // What the branch paid (PURCHASE only).
  @Column({ type: 'decimal', precision: 14, scale: 2, nullable: true })
  total_price: number | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  note: string | null;

  // Invoice no. (PURCHASE only; null for other types).
  @Column({ type: 'varchar', length: 40, nullable: true })
  invoice_no: string | null;

  // The central transfer that made this movement (TRANSFER_IN only).
  @Column({ type: 'varchar', length: 36, nullable: true })
  transfer_id: string | null;

  @ManyToOne(() => InventoryTransfer, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'transfer_id' })
  transfer: InventoryTransfer | null;

  // The Central Kitchen transfer that made this movement (KITCHEN_IN only).
  // The transfer row deletes this one with it (FK ON DELETE CASCADE).
  @Column({ type: 'varchar', length: 36, nullable: true })
  kitchen_transfer_id: string | null;

  // The outlet-to-outlet transfer that made this movement (OUTLET_IN /
  // OUTLET_OUT). The transfer row deletes both with it (ON DELETE CASCADE).
  @Column({ type: 'varchar', length: 36, nullable: true })
  branch_transfer_id: string | null;

  // The Stock Reset that made this movement (RESET / RETURN_OUT). Removed
  // when that reset is undone.
  @Column({ type: 'varchar', length: 36, nullable: true })
  reset_id: string | null;

  // The order that used it (SALE only).
  @Column({ type: 'varchar', length: 36, nullable: true })
  order_id: string | null;

  // What the stock used was worth (SALE only): quantity × the ingredient's
  // average purchase price at the time.
  @Column({ type: 'decimal', precision: 14, scale: 2, nullable: true })
  cost: number | null;

  // When it happened (may be earlier than when it was entered).
  @Column({ type: 'datetime' })
  occurred_at: Date;

  // users.id of whoever entered it.
  @Column({ type: 'varchar', length: 36, nullable: true })
  created_by: string | null;

  @CreateDateColumn()
  created_at: Date;
}
