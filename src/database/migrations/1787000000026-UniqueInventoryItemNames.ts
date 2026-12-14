import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Inventory item names must be unique. The app already refused duplicates;
 * this adds a unique index so two people adding the same name at the same
 * moment can't both get through. The column's collation is case-insensitive,
 * so "Egg" and "egg" clash too. Names are also tidied (trimmed, runs of spaces
 * collapsed) to match how the app now stores them.
 */
export class UniqueInventoryItemNames1787000000026 implements MigrationInterface {
  name = 'UniqueInventoryItemNames1787000000026';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      "UPDATE `inventory_items` SET `name` = TRIM(REGEXP_REPLACE(`name`, '[[:space:]]+', ' '))",
    );
    await queryRunner.query(
      'ALTER TABLE `inventory_items` ADD UNIQUE INDEX `UQ_inventory_items_name` (`name`)',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE `inventory_items` DROP INDEX `UQ_inventory_items_name`',
    );
  }
}
