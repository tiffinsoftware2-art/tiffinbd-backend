import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Branch } from '../../branches/entities/branch.entity';
import { InventoryItem } from './inventory-item.entity';

//   ZERO   - stock was set to zero in the chosen places
//   RETURN - stock was taken back from outlets to central
export enum StockResetAction {
  ZERO = 'ZERO',
  RETURN = 'RETURN',
}

export enum StockPlace {
  CENTRAL = 'CENTRAL',
  KITCHEN = 'KITCHEN',
  OUTLET = 'OUTLET',
}

// One Stock Reset by the Super Admin. Kept forever, also after an undo.
@Entity('stock_resets')
@Index('IDX_stock_resets_created_at', ['created_at'])
export class StockReset {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 10 })
  action: StockResetAction;

  @Column({ type: 'varchar', length: 500, nullable: true })
  note: string | null;

  @Column({ type: 'varchar', length: 36, nullable: true })
  created_by: string | null;

  @CreateDateColumn()
  created_at: Date;

  @Column({ type: 'datetime', nullable: true })
  undone_at: Date | null;

  @Column({ type: 'varchar', length: 36, nullable: true })
  undone_by: string | null;

  @OneToMany(() => StockResetLine, (l) => l.reset)
  lines: StockResetLine[];
}

// What a reset changed: one item in one place.
//
// Central's own stock isn't stored anywhere, so its CENTRAL lines ARE the
// change: central = purchases - sent out + active CENTRAL lines. Outlets and
// the kitchen store their stock, which was changed along with the line.
@Entity('stock_reset_lines')
@Index('IDX_stock_reset_lines_reset', ['reset_id'])
@Index('IDX_stock_reset_lines_item_place', ['item_id', 'place'])
@Index('IDX_stock_reset_lines_branch', ['branch_id'])
export class StockResetLine {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 36 })
  reset_id: string;

  @ManyToOne(() => StockReset, (r) => r.lines, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'reset_id' })
  reset: StockReset;

  @Column({ type: 'varchar', length: 36 })
  item_id: string;

  @ManyToOne(() => InventoryItem, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'item_id' })
  item: InventoryItem;

  @Column({ type: 'varchar', length: 10 })
  place: StockPlace;

  // OUTLET only.
  @Column({ type: 'varchar', length: 36, nullable: true })
  branch_id: string | null;

  @ManyToOne(() => Branch, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'branch_id' })
  branch: Branch | null;

  // Stock in this place just before.
  @Column({ type: 'decimal', precision: 12, scale: 3 })
  before_quantity: number;

  // Signed change to this place's stock.
  @Column({ type: 'decimal', precision: 12, scale: 3 })
  quantity: number;

  @Column({ type: 'varchar', length: 20 })
  unit_name: string;

  // What the quantity was worth (FIFO cost), never negative.
  @Column({ type: 'decimal', precision: 14, scale: 2 })
  value: number;

  // false once the reset was undone: the line no longer counts.
  @Column({ type: 'boolean', default: true })
  active: boolean;

  @CreateDateColumn()
  created_at: Date;
}
