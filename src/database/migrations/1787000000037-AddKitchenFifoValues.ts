import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * FIFO costing in the Central Kitchen: what central sent the kitchen
 * (kitchen_receipts) and what the kitchen sent to outlets (kitchen_transfers)
 * now carry their worth at the time, so every layer keeps its own price.
 * Existing rows stay NULL: they are valued at the item's average price, as
 * before. Nothing else changes.
 */
export class AddKitchenFifoValues1787000000037 implements MigrationInterface {
  name = 'AddKitchenFifoValues1787000000037';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE `kitchen_receipts` ADD `total_value` decimal(14,2) NULL',
    );
    await queryRunner.query(
      'ALTER TABLE `kitchen_transfers` ADD `total_value` decimal(14,2) NULL',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE `kitchen_transfers` DROP COLUMN `total_value`',
    );
    await queryRunner.query(
      'ALTER TABLE `kitchen_receipts` DROP COLUMN `total_value`',
    );
  }
}
