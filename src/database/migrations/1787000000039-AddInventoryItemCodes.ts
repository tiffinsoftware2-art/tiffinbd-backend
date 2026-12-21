import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Every inventory item gets its own code (e.g. INV-0001). Existing items are
 * numbered in the order they were added; new items get the next number unless
 * a code is typed in. Codes are unique (stored in upper case).
 */
export class AddInventoryItemCodes1787000000039 implements MigrationInterface {
  name = 'AddInventoryItemCodes1787000000039';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE `inventory_items` ADD `code` varchar(20) NULL AFTER `id`',
    );
    const rows: { id: string }[] = await queryRunner.query(
      'SELECT `id` FROM `inventory_items` ORDER BY `created_at`, `name`',
    );
    let n = 0;
    for (const r of rows) {
      n += 1;
      await queryRunner.query(
        'UPDATE `inventory_items` SET `code` = ? WHERE `id` = ?',
        [`INV-${String(n).padStart(4, '0')}`, r.id],
      );
    }
    await queryRunner.query(
      'ALTER TABLE `inventory_items` MODIFY `code` varchar(20) NOT NULL',
    );
    await queryRunner.query(
      'CREATE UNIQUE INDEX `UQ_inventory_items_code` ON `inventory_items` (`code`)',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'DROP INDEX `UQ_inventory_items_code` ON `inventory_items`',
    );
    await queryRunner.query('ALTER TABLE `inventory_items` DROP COLUMN `code`');
  }
}
