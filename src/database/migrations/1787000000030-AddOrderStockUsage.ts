import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Completed orders take stock from their branch:
 *   order_core_items           - which core items each order used (and the
 *                                lines that couldn't be linked), with cost
 *   branch_stock_movements     - new SALE rows, linked by order_id, with the
 *                                cost of the stock used
 *
 * Additive: one new table and two new nullable columns.
 */
export class AddOrderStockUsage1787000000030 implements MigrationInterface {
  name = 'AddOrderStockUsage1787000000030';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'CREATE TABLE `order_core_items` (' +
        '`id` varchar(36) NOT NULL, ' +
        '`order_id` varchar(36) NOT NULL, ' +
        '`branch_id` varchar(36) NOT NULL, ' +
        '`line_index` int NOT NULL, ' +
        '`line_name` varchar(255) NOT NULL, ' +
        '`line_quantity` decimal(12,3) NOT NULL, ' +
        '`menu_kind` varchar(10) NULL, ' +
        '`menu_item_id` varchar(36) NULL, ' +
        '`core_item_id` varchar(36) NULL, ' +
        '`core_item_name` varchar(255) NULL, ' +
        '`quantity` decimal(12,3) NULL, ' +
        '`cost` decimal(14,2) NOT NULL DEFAULT 0.00, ' +
        '`status` varchar(20) NOT NULL, ' +
        '`created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), ' +
        'INDEX `IDX_order_core_items_order` (`order_id`), ' +
        'INDEX `IDX_order_core_items_branch` (`branch_id`), ' +
        'PRIMARY KEY (`id`)) ENGINE=InnoDB',
    );
    await queryRunner.query(
      'ALTER TABLE `branch_stock_movements` ' +
        'ADD `order_id` varchar(36) NULL, ' +
        'ADD `cost` decimal(14,2) NULL, ' +
        'ADD INDEX `IDX_branch_stock_movements_order` (`order_id`)',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Put back the stock completed orders took, then drop their entries.
    await queryRunner.query(
      'UPDATE `branch_stock` s JOIN (' +
        'SELECT `branch_id`, `item_id`, SUM(`quantity`) AS q FROM `branch_stock_movements` ' +
        "WHERE `type` = 'SALE' GROUP BY `branch_id`, `item_id`" +
        ') x ON x.`branch_id` = s.`branch_id` AND x.`item_id` = s.`item_id` ' +
        'SET s.`quantity` = s.`quantity` - x.q',
    );
    await queryRunner.query(
      "DELETE FROM `branch_stock_movements` WHERE `type` = 'SALE'",
    );
    await queryRunner.query(
      'ALTER TABLE `branch_stock_movements` ' +
        'DROP INDEX `IDX_branch_stock_movements_order`, ' +
        'DROP COLUMN `cost`, DROP COLUMN `order_id`',
    );
    await queryRunner.query('DROP TABLE `order_core_items`');
  }
}
