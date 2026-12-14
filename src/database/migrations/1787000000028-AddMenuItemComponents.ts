import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Menu items made from core items: which core items, and how many of each, go
 * into a menu item — for website menu items (menu_item_components) and
 * platform menu items (platform_menu_item_components).
 *
 * Purely additive: two new tables. The menu tables and the website / app menu
 * feeds are not touched.
 */
export class AddMenuItemComponents1787000000028 implements MigrationInterface {
  name = 'AddMenuItemComponents1787000000028';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'CREATE TABLE `menu_item_components` (' +
        '`id` varchar(36) NOT NULL, ' +
        '`menu_item_id` varchar(36) NOT NULL, ' +
        '`core_item_id` varchar(36) NOT NULL, ' +
        '`quantity` decimal(10,3) NOT NULL, ' +
        '`created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), ' +
        'UNIQUE INDEX `UQ_menu_item_components_item_core` (`menu_item_id`, `core_item_id`), ' +
        'INDEX `IDX_menu_item_components_core` (`core_item_id`), ' +
        'PRIMARY KEY (`id`), ' +
        'CONSTRAINT `FK_menu_item_components_menu_item` FOREIGN KEY (`menu_item_id`) ' +
        'REFERENCES `menu_items` (`id`) ON DELETE CASCADE ON UPDATE NO ACTION, ' +
        'CONSTRAINT `FK_menu_item_components_core_item` FOREIGN KEY (`core_item_id`) ' +
        'REFERENCES `core_items` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION' +
        ') ENGINE=InnoDB',
    );
    await queryRunner.query(
      'CREATE TABLE `platform_menu_item_components` (' +
        '`id` varchar(36) NOT NULL, ' +
        '`platform_menu_item_id` varchar(36) NOT NULL, ' +
        '`core_item_id` varchar(36) NOT NULL, ' +
        '`quantity` decimal(10,3) NOT NULL, ' +
        '`created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), ' +
        'UNIQUE INDEX `UQ_platform_menu_item_components_item_core` (`platform_menu_item_id`, `core_item_id`), ' +
        'INDEX `IDX_platform_menu_item_components_core` (`core_item_id`), ' +
        'PRIMARY KEY (`id`), ' +
        'CONSTRAINT `FK_platform_menu_item_components_item` FOREIGN KEY (`platform_menu_item_id`) ' +
        'REFERENCES `platform_menu_items` (`id`) ON DELETE CASCADE ON UPDATE NO ACTION, ' +
        'CONSTRAINT `FK_platform_menu_item_components_core_item` FOREIGN KEY (`core_item_id`) ' +
        'REFERENCES `core_items` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION' +
        ') ENGINE=InnoDB',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE `platform_menu_item_components`');
    await queryRunner.query('DROP TABLE `menu_item_components`');
  }
}
