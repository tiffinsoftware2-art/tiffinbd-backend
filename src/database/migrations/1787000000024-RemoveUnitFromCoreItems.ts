import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Core items have no unit: drop `core_items.unit_id` (and its index and
 * foreign key to inventory_units).
 */
export class RemoveUnitFromCoreItems1787000000024 implements MigrationInterface {
  name = 'RemoveUnitFromCoreItems1787000000024';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE `core_items` ' +
        'DROP FOREIGN KEY `FK_core_items_unit`, ' +
        'DROP INDEX `IDX_core_items_unit`, ' +
        'DROP COLUMN `unit_id`',
    );
  }

  // Only reversible while every core item can be given a unit; the first unit
  // (by name) is used.
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE `core_items` ADD `unit_id` varchar(36) NULL',
    );
    await queryRunner.query(
      'UPDATE `core_items` SET `unit_id` = (SELECT `id` FROM `inventory_units` ORDER BY `name` LIMIT 1)',
    );
    await queryRunner.query(
      'ALTER TABLE `core_items` ' +
        'MODIFY `unit_id` varchar(36) NOT NULL, ' +
        'ADD INDEX `IDX_core_items_unit` (`unit_id`), ' +
        'ADD CONSTRAINT `FK_core_items_unit` FOREIGN KEY (`unit_id`) ' +
        'REFERENCES `inventory_units` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION',
    );
  }
}
