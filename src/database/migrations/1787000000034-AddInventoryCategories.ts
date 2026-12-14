import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Inventory categories: items are filed under a category chosen when the item
 * is added. `category_id` is nullable so items that already exist stay valid
 * (they show as "Uncategorised" until someone files them); the app requires
 * a category for every NEW item. A category in use cannot be deleted (RESTRICT).
 */
export class AddInventoryCategories1787000000034 implements MigrationInterface {
  name = 'AddInventoryCategories1787000000034';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'CREATE TABLE `inventory_categories` (' +
        '`id` varchar(36) NOT NULL, ' +
        '`name` varchar(100) NOT NULL, ' +
        '`created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), ' +
        '`updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6), ' +
        'UNIQUE INDEX `UQ_inventory_categories_name` (`name`), ' +
        'PRIMARY KEY (`id`)) ENGINE=InnoDB',
    );
    await queryRunner.query(
      'ALTER TABLE `inventory_items` ' +
        'ADD `category_id` varchar(36) NULL, ' +
        'ADD INDEX `IDX_inventory_items_category` (`category_id`), ' +
        'ADD CONSTRAINT `FK_inventory_items_category` FOREIGN KEY (`category_id`) ' +
        'REFERENCES `inventory_categories` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE `inventory_items` ' +
        'DROP FOREIGN KEY `FK_inventory_items_category`, ' +
        'DROP INDEX `IDX_inventory_items_category`, ' +
        'DROP COLUMN `category_id`',
    );
    await queryRunner.query('DROP TABLE `inventory_categories`');
  }
}
