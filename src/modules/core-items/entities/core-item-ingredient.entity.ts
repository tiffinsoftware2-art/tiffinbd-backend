import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { InventoryItem } from '../../inventory/entities/inventory-item.entity';
import { CoreItem } from './core-item.entity';

// One line of a core item's recipe: how much of an inventory item it takes.
// Every core item has at least one line (enforced by CoreItemsService): a core
// item cannot exist without its recipe.
@Entity('core_item_ingredients')
@Index('UQ_core_item_ingredients_core_item', ['core_item_id', 'item_id'], {
  unique: true,
})
@Index('IDX_core_item_ingredients_item', ['item_id'])
export class CoreItemIngredient {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 36 })
  core_item_id: string;

  // Deleting a core item deletes its recipe.
  @ManyToOne(() => CoreItem, (c) => c.ingredients, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'core_item_id' })
  core_item: CoreItem;

  @Column({ type: 'varchar', length: 36 })
  item_id: string;

  // RESTRICT: an inventory item used in a recipe cannot be deleted.
  @ManyToOne(() => InventoryItem, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'item_id' })
  item: InventoryItem;

  // In the inventory item's own unit (gm, pcs, …).
  @Column({ type: 'decimal', precision: 12, scale: 3 })
  quantity: number;

  @CreateDateColumn()
  created_at: Date;
}
