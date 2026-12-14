import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Inventory units become their own list (`inventory_units`), each with a
 * default quantity that every item in that unit uses. Items point at a unit
 * instead of holding free-text `unit` and their own `default_quantity`.
 *
 * Also changes what the item's `default_price` means: it was the price for ONE
 * unit (one gram, one piece); it is now the price for the unit's default
 * quantity (e.g. ৳350 for 1000 gm). Existing prices are converted.
 *
 * Purchases keep the unit's name at the time of purchase (`unit_name`) and the
 * amount paid (`total_price`); the per-unit `unit_price` column is dropped.
 *
 * Existing rows are carried over: one unit is created for each distinct unit
 * text already used by an item (taking the largest default quantity among
 * items sharing it), and each item is linked to it.
 */
export class AddInventoryUnits1787000000019 implements MigrationInterface {
  name = 'AddInventoryUnits1787000000019';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'CREATE TABLE `inventory_units` (' +
        '`id` varchar(36) NOT NULL, ' +
        '`name` varchar(20) NOT NULL, ' +
        '`default_quantity` decimal(12,3) NOT NULL DEFAULT 1.000, ' +
        '`created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), ' +
        '`updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6), ' +
        'UNIQUE INDEX `UQ_inventory_units_name` (`name`), ' +
        'PRIMARY KEY (`id`)) ENGINE=InnoDB',
    );

    // Carry over the units already typed on items.
    await queryRunner.query(
      'INSERT INTO `inventory_units` (`id`, `name`, `default_quantity`) ' +
        'SELECT UUID(), MIN(`unit`), MAX(`default_quantity`) ' +
        'FROM `inventory_items` GROUP BY `unit`',
    );

    // Link items to their unit; convert the per-unit price to a price for the
    // unit's default quantity.
    await queryRunner.query(
      'ALTER TABLE `inventory_items` ADD `unit_id` varchar(36) NULL',
    );
    await queryRunner.query(
      'UPDATE `inventory_items` i JOIN `inventory_units` u ON u.`name` = i.`unit` ' +
        'SET i.`unit_id` = u.`id`, ' +
        'i.`default_price` = ROUND(i.`default_price` * u.`default_quantity`, 2)',
    );
    await queryRunner.query(
      'ALTER TABLE `inventory_items` ' +
        'MODIFY `unit_id` varchar(36) NOT NULL, ' +
        'ADD INDEX `IDX_inventory_items_unit` (`unit_id`), ' +
        'ADD CONSTRAINT `FK_inventory_items_unit` FOREIGN KEY (`unit_id`) ' +
        'REFERENCES `inventory_units` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION, ' +
        'DROP COLUMN `unit`, ' +
        'DROP COLUMN `default_quantity`',
    );

    // Purchases: remember the unit name; keep only the total paid.
    await queryRunner.query(
      "ALTER TABLE `inventory_purchases` ADD `unit_name` varchar(20) NOT NULL DEFAULT ''",
    );
    await queryRunner.query(
      'UPDATE `inventory_purchases` p ' +
        'JOIN `inventory_items` i ON i.`id` = p.`item_id` ' +
        'JOIN `inventory_units` u ON u.`id` = i.`unit_id` ' +
        'SET p.`unit_name` = u.`name`',
    );
    await queryRunner.query(
      'ALTER TABLE `inventory_purchases` ' +
        'ALTER `unit_name` DROP DEFAULT, ' +
        'DROP COLUMN `unit_price`',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE `inventory_purchases` ADD `unit_price` decimal(10,2) NOT NULL DEFAULT 0.00',
    );
    await queryRunner.query(
      'UPDATE `inventory_purchases` SET `unit_price` = ROUND(`total_price` / `quantity`, 2)',
    );
    await queryRunner.query(
      'ALTER TABLE `inventory_purchases` ALTER `unit_price` DROP DEFAULT, DROP COLUMN `unit_name`',
    );

    await queryRunner.query(
      'ALTER TABLE `inventory_items` ' +
        "ADD `unit` varchar(20) NOT NULL DEFAULT 'pcs', " +
        'ADD `default_quantity` decimal(12,3) NOT NULL DEFAULT 1.000',
    );
    await queryRunner.query(
      'UPDATE `inventory_items` i JOIN `inventory_units` u ON u.`id` = i.`unit_id` ' +
        'SET i.`unit` = u.`name`, i.`default_quantity` = u.`default_quantity`, ' +
        'i.`default_price` = ROUND(i.`default_price` / u.`default_quantity`, 2)',
    );
    await queryRunner.query(
      'ALTER TABLE `inventory_items` ' +
        'DROP FOREIGN KEY `FK_inventory_items_unit`, ' +
        'DROP INDEX `IDX_inventory_items_unit`, ' +
        'DROP COLUMN `unit_id`',
    );

    await queryRunner.query('DROP TABLE `inventory_units`');
  }
}
