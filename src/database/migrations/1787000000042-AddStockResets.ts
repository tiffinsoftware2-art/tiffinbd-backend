import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Stock Reset (Super Admin): `stock_resets` (one row per reset / return) and
 * `stock_reset_lines` (what changed, per item and place), and a link from the
 * outlet movements a reset made. Additive: two new tables, one new column.
 */
export class AddStockResets1787000000042 implements MigrationInterface {
  name = 'AddStockResets1787000000042';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      'CREATE TABLE `stock_resets` (' +
        '`id` varchar(36) NOT NULL, ' +
        '`action` varchar(10) NOT NULL, ' +
        '`note` varchar(500) NULL, ' +
        '`created_by` varchar(36) NULL, ' +
        '`created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), ' +
        '`undone_at` datetime NULL, ' +
        '`undone_by` varchar(36) NULL, ' +
        'INDEX `IDX_stock_resets_created_at` (`created_at`), ' +
        'PRIMARY KEY (`id`)' +
        ') ENGINE=InnoDB',
    );
    await q.query(
      'CREATE TABLE `stock_reset_lines` (' +
        '`id` varchar(36) NOT NULL, ' +
        '`reset_id` varchar(36) NOT NULL, ' +
        '`item_id` varchar(36) NOT NULL, ' +
        '`place` varchar(10) NOT NULL, ' +
        '`branch_id` varchar(36) NULL, ' +
        '`before_quantity` decimal(12,3) NOT NULL, ' +
        '`quantity` decimal(12,3) NOT NULL, ' +
        '`unit_name` varchar(20) NOT NULL, ' +
        '`value` decimal(14,2) NOT NULL, ' +
        '`active` tinyint NOT NULL DEFAULT 1, ' +
        '`created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), ' +
        'INDEX `IDX_stock_reset_lines_reset` (`reset_id`), ' +
        'INDEX `IDX_stock_reset_lines_item_place` (`item_id`, `place`), ' +
        'INDEX `IDX_stock_reset_lines_branch` (`branch_id`), ' +
        'PRIMARY KEY (`id`), ' +
        'CONSTRAINT `FK_stock_reset_lines_reset` FOREIGN KEY (`reset_id`) REFERENCES `stock_resets` (`id`) ON DELETE CASCADE ON UPDATE NO ACTION, ' +
        'CONSTRAINT `FK_stock_reset_lines_item` FOREIGN KEY (`item_id`) REFERENCES `inventory_items` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION, ' +
        'CONSTRAINT `FK_stock_reset_lines_branch` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION' +
        ') ENGINE=InnoDB',
    );
    await q.query(
      'ALTER TABLE `branch_stock_movements` ADD `reset_id` varchar(36) NULL, ' +
        'ADD INDEX `IDX_branch_stock_movements_reset` (`reset_id`), ' +
        'ADD CONSTRAINT `FK_branch_stock_movements_reset` FOREIGN KEY (`reset_id`) ' +
        'REFERENCES `stock_resets` (`id`) ON DELETE CASCADE ON UPDATE NO ACTION',
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    // Undo every reset's effect on stored stock before dropping them.
    // (Central stock is worked out from the lines, so it needs nothing.)
    await q.query(
      'UPDATE `branch_stock` s JOIN (' +
        'SELECT `branch_id`, `item_id`, SUM(`quantity`) AS d FROM `branch_stock_movements` ' +
        'WHERE `reset_id` IS NOT NULL GROUP BY `branch_id`, `item_id`' +
        ') x ON x.`branch_id` = s.`branch_id` AND x.`item_id` = s.`item_id` ' +
        'SET s.`quantity` = s.`quantity` - x.d',
    );
    await q.query(
      'UPDATE `kitchen_stock` k JOIN (' +
        'SELECT `item_id`, SUM(`quantity`) AS d FROM `stock_reset_lines` ' +
        "WHERE `place` = 'KITCHEN' AND `active` = 1 GROUP BY `item_id`" +
        ') x ON x.`item_id` = k.`item_id` ' +
        'SET k.`quantity` = k.`quantity` - x.d',
    );
    await q.query(
      'DELETE FROM `branch_stock_movements` WHERE `reset_id` IS NOT NULL',
    );
    await q.query(
      'ALTER TABLE `branch_stock_movements` DROP FOREIGN KEY `FK_branch_stock_movements_reset`, ' +
        'DROP INDEX `IDX_branch_stock_movements_reset`, DROP COLUMN `reset_id`',
    );
    await q.query('DROP TABLE `stock_reset_lines`');
    await q.query('DROP TABLE `stock_resets`');
  }
}
