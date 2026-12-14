import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * An item can have its own default quantity (typed when the item is added).
 * Null = use the unit's default quantity, as before — so every existing item
 * behaves exactly the same. The default quantity only pre-fills forms and
 * sets the price-per-unit for items with no purchases; recorded purchases,
 * transfers and order costs keep their own numbers.
 */
export class AddItemDefaultQuantity1787000000035 implements MigrationInterface {
  name = 'AddItemDefaultQuantity1787000000035';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE `inventory_items` ADD `default_quantity` decimal(12,3) NULL',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE `inventory_items` DROP COLUMN `default_quantity`',
    );
  }
}
