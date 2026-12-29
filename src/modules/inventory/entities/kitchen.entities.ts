import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Branch } from '../../branches/entities/branch.entity';
import { InventoryItem } from './inventory-item.entity';

// ── Central Kitchen (D) ─────────────────────────────────────────────────────
// A sub-store of the central store. It receives raw materials from central,
// makes final products from them with kitchen recipes, and sends the final
// products to outlets. Its stock counts as part of central.

// One line of a final product's kitchen recipe: raw material needed for one
// batch (in the raw item's own unit).
@Entity('kitchen_recipe_lines')
@Index('UQ_kitchen_recipe_lines_final_raw', ['final_item_id', 'raw_item_id'], {
  unique: true,
})
@Index('IDX_kitchen_recipe_lines_raw', ['raw_item_id'])
export class KitchenRecipeLine {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 36 })
  final_item_id: string;

  @ManyToOne(() => InventoryItem, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'final_item_id' })
  final_item: InventoryItem;

  @Column({ type: 'varchar', length: 36 })
  raw_item_id: string;

  @ManyToOne(() => InventoryItem, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'raw_item_id' })
  raw_item: InventoryItem;

  @Column({ type: 'decimal', precision: 12, scale: 3 })
  quantity: number;
}

// What the kitchen has on hand, per item (raw materials and final products).
@Entity('kitchen_stock')
@Index('UQ_kitchen_stock_item', ['item_id'], { unique: true })
export class KitchenStock {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 36 })
  item_id: string;

  @ManyToOne(() => InventoryItem, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'item_id' })
  item: InventoryItem;

  @Column({ type: 'decimal', precision: 12, scale: 3, default: 0 })
  quantity: number;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}

// Raw materials sent from the central store to the kitchen. Takes them out of
// central's own stock and adds them to the kitchen's.
@Entity('kitchen_receipts')
@Index('IDX_kitchen_receipts_item', ['item_id'])
@Index('IDX_kitchen_receipts_received_at', ['received_at'])
export class KitchenReceipt {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 36 })
  item_id: string;

  @ManyToOne(() => InventoryItem, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'item_id' })
  item: InventoryItem;

  @Column({ type: 'decimal', precision: 12, scale: 3 })
  quantity: number;

  @Column({ type: 'varchar', length: 20 })
  unit_name: string;

  // What it was worth when it moved (FIFO cost). Null = before this was recorded.
  @Column({ type: 'decimal', precision: 14, scale: 2, nullable: true })
  total_value: number | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  note: string | null;

  @Column({ type: 'datetime' })
  received_at: Date;

  @Column({ type: 'varchar', length: 36, nullable: true })
  created_by: string | null;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}

// One production run: `batches` of a final product's recipe were made. Its
// raw materials (KitchenProductionInput) left the kitchen's stock and
// `quantity` of the final product was added. `cost` = what those raw
// materials were worth.
@Entity('kitchen_productions')
@Index('IDX_kitchen_productions_item', ['item_id'])
@Index('IDX_kitchen_productions_produced_at', ['produced_at'])
export class KitchenProduction {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 36 })
  item_id: string;

  @ManyToOne(() => InventoryItem, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'item_id' })
  item: InventoryItem;

  @Column({ type: 'decimal', precision: 12, scale: 3 })
  batches: number;

  // Final product made (batches × yield).
  @Column({ type: 'decimal', precision: 12, scale: 3 })
  quantity: number;

  @Column({ type: 'varchar', length: 20 })
  unit_name: string;

  @Column({ type: 'decimal', precision: 14, scale: 2 })
  cost: number;

  @Column({ type: 'varchar', length: 500, nullable: true })
  note: string | null;

  @Column({ type: 'datetime' })
  produced_at: Date;

  @Column({ type: 'varchar', length: 36, nullable: true })
  created_by: string | null;

  @OneToMany(() => KitchenProductionInput, (i) => i.production)
  inputs: KitchenProductionInput[];

  @CreateDateColumn()
  created_at: Date;
}

// A raw material used by one production run.
@Entity('kitchen_production_inputs')
@Index('IDX_kitchen_production_inputs_production', ['production_id'])
@Index('IDX_kitchen_production_inputs_item', ['item_id'])
export class KitchenProductionInput {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 36 })
  production_id: string;

  @ManyToOne(() => KitchenProduction, (p) => p.inputs, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'production_id' })
  production: KitchenProduction;

  @Column({ type: 'varchar', length: 36 })
  item_id: string;

  @ManyToOne(() => InventoryItem, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'item_id' })
  item: InventoryItem;

  @Column({ type: 'decimal', precision: 12, scale: 3 })
  quantity: number;

  @Column({ type: 'varchar', length: 20 })
  unit_name: string;

  @Column({ type: 'decimal', precision: 14, scale: 2 })
  cost: number;
}

// Final products (or, for a refill request, raw materials) sent from the
// kitchen to an outlet. Takes them out of the
// kitchen's stock and adds them to the outlet's (a KITCHEN_IN movement).
@Entity('kitchen_transfers')
@Index('IDX_kitchen_transfers_item', ['item_id'])
@Index('IDX_kitchen_transfers_branch', ['branch_id'])
@Index('IDX_kitchen_transfers_transferred_at', ['transferred_at'])
export class KitchenTransfer {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 36 })
  item_id: string;

  @ManyToOne(() => InventoryItem, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'item_id' })
  item: InventoryItem;

  @Column({ type: 'varchar', length: 36 })
  branch_id: string;

  @ManyToOne(() => Branch, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'branch_id' })
  branch: Branch;

  @Column({ type: 'decimal', precision: 12, scale: 3 })
  quantity: number;

  @Column({ type: 'varchar', length: 20 })
  unit_name: string;

  // What it was worth when it moved (FIFO cost). Null = before this was recorded.
  @Column({ type: 'decimal', precision: 14, scale: 2, nullable: true })
  total_value: number | null;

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
