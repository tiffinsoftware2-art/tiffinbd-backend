import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { PlatformMenuItem } from '../../platform-menu/entities/platform-menu-item.entity';
import { CoreItem } from './core-item.entity';

// One part of a platform menu item (Foodpanda, Pathao, …): how many of a core
// item it contains. Same idea as MenuItemComponent.
@Entity('platform_menu_item_components')
@Index(
  'UQ_platform_menu_item_components_item_core',
  ['platform_menu_item_id', 'core_item_id'],
  { unique: true },
)
@Index('IDX_platform_menu_item_components_core', ['core_item_id'])
export class PlatformMenuItemComponent {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 36 })
  platform_menu_item_id: string;

  // Deleting a platform menu item deletes its parts.
  @ManyToOne(() => PlatformMenuItem, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'platform_menu_item_id' })
  platform_menu_item: PlatformMenuItem;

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
