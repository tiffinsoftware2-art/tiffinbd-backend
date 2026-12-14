import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

// A group inventory items are filed under (Spices, Meat, Sauces…), kept on the
// Categories tab of the Inventory page. A new item is added under a category.
// Names are unique (ignoring case). A category with items cannot be deleted.
@Entity('inventory_categories')
@Index('UQ_inventory_categories_name', ['name'], { unique: true })
export class InventoryCategory {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ length: 100 })
  name: string;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
