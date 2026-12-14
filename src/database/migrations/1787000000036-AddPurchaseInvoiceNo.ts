import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Every purchase now carries an invoice number, so purchases can be found by
 * invoice. One invoice can have many rows (items, any category). When no
 * number is typed, the purchase date is used as DDMMYYYY (Dhaka day), e.g.
 * 14122026 — this migration gives existing purchases that same number.
 *
 * Covers central purchases (inventory_purchases, NOT NULL) and outlets' own
 * purchases (PURCHASE rows in branch_stock_movements; other movement types
 * keep it NULL). The +6h shift is the same Dhaka-day logic the code uses.
 */
export class AddPurchaseInvoiceNo1787000000036 implements MigrationInterface {
  name = 'AddPurchaseInvoiceNo1787000000036';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE `inventory_purchases` ADD `invoice_no` varchar(40) NULL',
    );
    await queryRunner.query(
      "UPDATE `inventory_purchases` SET `invoice_no` = DATE_FORMAT(DATE_ADD(`purchased_at`, INTERVAL 6 HOUR), '%d%m%Y')",
    );
    await queryRunner.query(
      'ALTER TABLE `inventory_purchases` MODIFY `invoice_no` varchar(40) NOT NULL',
    );
    await queryRunner.query(
      'CREATE INDEX `IDX_inventory_purchases_invoice_no` ON `inventory_purchases` (`invoice_no`)',
    );

    await queryRunner.query(
      'ALTER TABLE `branch_stock_movements` ADD `invoice_no` varchar(40) NULL',
    );
    await queryRunner.query(
      "UPDATE `branch_stock_movements` SET `invoice_no` = DATE_FORMAT(DATE_ADD(`occurred_at`, INTERVAL 6 HOUR), '%d%m%Y') WHERE `type` = 'PURCHASE'",
    );
    await queryRunner.query(
      'CREATE INDEX `IDX_branch_stock_movements_invoice_no` ON `branch_stock_movements` (`invoice_no`)',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'DROP INDEX `IDX_branch_stock_movements_invoice_no` ON `branch_stock_movements`',
    );
    await queryRunner.query(
      'ALTER TABLE `branch_stock_movements` DROP COLUMN `invoice_no`',
    );
    await queryRunner.query(
      'DROP INDEX `IDX_inventory_purchases_invoice_no` ON `inventory_purchases`',
    );
    await queryRunner.query(
      'ALTER TABLE `inventory_purchases` DROP COLUMN `invoice_no`',
    );
  }
}
