import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * An inventory item can have a second unit with a fixed conversion
 * (e.g. Egg: 1 pcs = 57 gm). Quantities are still stored in the item's own
 * unit; the second unit only converts what people type.
 */
export class AddItemSecondUnit1787000000041 implements MigrationInterface {
  name = 'AddItemSecondUnit1787000000041';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE `inventory_items` ADD `alt_unit_id` varchar(36) NULL, ADD `alt_per_base` decimal(18,6) NULL',
    );
    await queryRunner.query(
      'ALTER TABLE `inventory_items` ADD CONSTRAINT `FK_inventory_items_alt_unit` FOREIGN KEY (`alt_unit_id`) REFERENCES `inventory_units` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE `inventory_items` DROP FOREIGN KEY `FK_inventory_items_alt_unit`',
    );
    await queryRunner.query(
      'ALTER TABLE `inventory_items` DROP COLUMN `alt_per_base`, DROP COLUMN `alt_unit_id`',
    );
  }
}
