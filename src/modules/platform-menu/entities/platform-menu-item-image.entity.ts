import { Column, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';

// A photo uploaded from the dashboard for one platform menu item. Kept in its
// own table so listing the platform menu never loads image bytes. Like the
// platform menu itself, it is private to the dashboard (never on the website).
@Entity('platform_menu_item_images')
export class PlatformMenuItemImage {
  // Same value as platform_menu_items.id (one photo per item).
  @PrimaryColumn({ type: 'varchar', length: 36 })
  platform_menu_item_id: string;

  @Column({ type: 'mediumblob' })
  data: Buffer;

  @Column({ type: 'varchar', length: 50 })
  mime_type: string;

  @UpdateDateColumn({ precision: 3 })
  updated_at: Date;
}
