import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Outlet-to-outlet transfers: `branch_transfers`, and a link from each
 * branch_stock_movements row (OUTLET_OUT at the sender, OUTLET_IN at the
 * receiver) to its transfer. Additive: one new table, one new column.
 */
export class AddOutletTransfers1787000000032 implements MigrationInterface {
  name = 'AddOutletTransfers1787000000032';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      'CREATE TABLE `branch_transfers` (' +
        '`id` varchar(36) NOT NULL, ' +
        '`from_branch_id` varchar(36) NOT NULL, ' +
        '`to_branch_id` varchar(36) NOT NULL, ' +
        '`item_id` varchar(36) NOT NULL, ' +
        '`quantity` decimal(12,3) NOT NULL, ' +
        '`unit_name` varchar(20) NOT NULL, ' +
        '`note` varchar(500) NULL, ' +
        '`transferred_at` datetime NOT NULL, ' +
        '`created_by` varchar(36) NULL, ' +
        '`created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), ' +
        '`updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6), ' +
        'INDEX `IDX_branch_transfers_from` (`from_branch_id`), ' +
        'INDEX `IDX_branch_transfers_to` (`to_branch_id`), ' +
        'INDEX `IDX_branch_transfers_item` (`item_id`), ' +
        'INDEX `IDX_branch_transfers_transferred_at` (`transferred_at`), ' +
        'PRIMARY KEY (`id`), ' +
        'CONSTRAINT `FK_branch_transfers_from` FOREIGN KEY (`from_branch_id`) REFERENCES `branches` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION, ' +
        'CONSTRAINT `FK_branch_transfers_to` FOREIGN KEY (`to_branch_id`) REFERENCES `branches` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION, ' +
        'CONSTRAINT `FK_branch_transfers_item` FOREIGN KEY (`item_id`) REFERENCES `inventory_items` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION' +
        ') ENGINE=InnoDB',
    );
    await q.query(
      'ALTER TABLE `branch_stock_movements` ADD `branch_transfer_id` varchar(36) NULL, ' +
        'ADD INDEX `IDX_branch_stock_movements_branch_transfer` (`branch_transfer_id`), ' +
        'ADD CONSTRAINT `FK_branch_stock_movements_branch_transfer` FOREIGN KEY (`branch_transfer_id`) ' +
        'REFERENCES `branch_transfers` (`id`) ON DELETE CASCADE ON UPDATE NO ACTION',
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    // Undo every outlet transfer's effect on stock before dropping them.
    await q.query(
      'UPDATE `branch_stock` s JOIN (' +
        'SELECT `branch_id`, `item_id`, SUM(`quantity`) AS d FROM `branch_stock_movements` ' +
        "WHERE `type` IN ('OUTLET_IN', 'OUTLET_OUT') GROUP BY `branch_id`, `item_id`" +
        ') x ON x.`branch_id` = s.`branch_id` AND x.`item_id` = s.`item_id` ' +
        'SET s.`quantity` = s.`quantity` - x.d',
    );
    await q.query(
      'ALTER TABLE `branch_stock_movements` DROP FOREIGN KEY `FK_branch_stock_movements_branch_transfer`, ' +
        'DROP INDEX `IDX_branch_stock_movements_branch_transfer`, DROP COLUMN `branch_transfer_id`',
    );
    await q.query('DROP TABLE `branch_transfers`');
  }
}
