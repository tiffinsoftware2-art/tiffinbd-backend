import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { CoreItemIngredient } from './core-item-ingredient.entity';

// A core food item (e.g. "Chicken curry base", "Plain rice"), kept in its own
// Core Items section of the dashboard. Defined by its recipe: the inventory
// items it is made from (see CoreItemIngredient) — never without one.
@Entity('core_items')
@Index('UQ_core_items_name', ['name'], { unique: true })
export class CoreItem {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ length: 255 })
  name: string;

  @Column({ type: 'varchar', length: 500, nullable: true })
  description: string | null;

  // Inactive core items stay in the list but are marked as not in use.
  @Column({ default: true })
  is_active: boolean;

  @OneToMany(() => CoreItemIngredient, (i) => i.core_item)
  ingredients: CoreItemIngredient[];

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
