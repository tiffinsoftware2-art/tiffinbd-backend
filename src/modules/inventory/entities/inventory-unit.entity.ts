import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

// A unit items are counted in (gm, kg, pcs, litre…), kept on the Units tab of
// the Inventory page. Its `default_quantity` is the default quantity of EVERY
// item in this unit: changing it here changes it for all of them at once.
// Purchases already recorded keep their own quantity.
@Entity('inventory_units')
@Index('UQ_inventory_units_name', ['name'], { unique: true })
export class InventoryUnit {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ length: 20 })
  name: string;

  @Column({ type: 'decimal', precision: 12, scale: 3, default: 1 })
  default_quantity: number;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
