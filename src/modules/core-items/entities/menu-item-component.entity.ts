import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { MenuItem } from '../../menu/entities/menu-item.entity';
import { CoreItem } from './core-item.entity';

// One part of a website menu item (Menu Management): how many of a core item
// it contains. E.g. "Fried rice with chicken fry" = 1 × Fried rice
// + 2 × Chicken fry. Kept in its own table so the menu tables and the website
// / app menu feeds are untouched.
@Entity('menu_item_components')
@Index('UQ_menu_item_components_item_core', ['menu_item_id', 'core_item_id'], {
  unique: true,
})
@Index('IDX_menu_item_components_core', ['core_item_id'])
export class MenuItemComponent {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 36 })
  menu_item_id: string;

  // Deleting a menu item deletes its parts.
  @ManyToOne(() => MenuItem, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'menu_item_id' })
  menu_item: MenuItem;

  @Column({ type: 'varchar', length: 36 })
  core_item_id: string;

  // RESTRICT: a core item used in a menu cannot be deleted.
  @ManyToOne(() => CoreItem, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'core_item_id' })
  core_item: CoreItem;

  @Column({ type: 'decimal', precision: 10, scale: 3 })
  quantity: number;

  @CreateDateColumn()
  created_at: Date;
}
