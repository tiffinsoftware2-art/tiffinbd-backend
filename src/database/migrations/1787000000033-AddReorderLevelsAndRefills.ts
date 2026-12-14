import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Reorder levels, refill requests and transfer values:
 *   inventory_items.reorder_level / reorder_quantity - central ROL / ROQ
 *   branch_item_levels                                - an outlet's minimum (+ ROQ) per item
 *   refill_requests                                   - outlet asks central / kitchen for more
 *   inventory_transfers.total_value                   - what a central transfer was worth
 *
 * Additive: two new tables and new nullable columns.
 */
export class AddReorderLevelsAndRefills1787000000033 implements MigrationInterface {
  name = 'AddReorderLevelsAndRefills1787000000033';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      'ALTER TABLE `inventory_items` ADD `reorder_level` decimal(12,3) NULL, ADD `reorder_quantity` decimal(12,3) NULL',
    );
    await q.query(
      'ALTER TABLE `inventory_transfers` ADD `total_value` decimal(14,2) NULL',
    );
    await q.query(
      'CREATE TABLE `branch_item_levels` (' +
        '`id` varchar(36) NOT NULL, `branch_id` varchar(36) NOT NULL, `item_id` varchar(36) NOT NULL, ' +
        '`min_quantity` decimal(12,3) NOT NULL, `reorder_quantity` decimal(12,3) NULL, ' +
        '`created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), ' +
        '`updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6), ' +
        'UNIQUE INDEX `UQ_branch_item_levels_branch_item` (`branch_id`, `item_id`), ' +
        'INDEX `IDX_branch_item_levels_item` (`item_id`), PRIMARY KEY (`id`), ' +
        'CONSTRAINT `FK_branch_item_levels_branch` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION, ' +
        'CONSTRAINT `FK_branch_item_levels_item` FOREIGN KEY (`item_id`) REFERENCES `inventory_items` (`id`) ON DELETE CASCADE ON UPDATE NO ACTION' +
        ') ENGINE=InnoDB',
    );
    await q.query(
      'CREATE TABLE `refill_requests` (' +
        '`id` varchar(36) NOT NULL, `branch_id` varchar(36) NOT NULL, `item_id` varchar(36) NOT NULL, ' +
        '`quantity` decimal(12,3) NOT NULL, `unit_name` varchar(20) NOT NULL, ' +
        "`source` varchar(10) NOT NULL, `status` varchar(12) NOT NULL DEFAULT 'PENDING', " +
        '`note` varchar(500) NULL, `fulfilled_quantity` decimal(12,3) NULL, `response_note` varchar(500) NULL, ' +
        '`requested_by` varchar(36) NULL, `handled_by` varchar(36) NULL, `handled_at` datetime NULL, ' +
        '`created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), ' +
        '`updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6), ' +
        'INDEX `IDX_refill_requests_branch` (`branch_id`), INDEX `IDX_refill_requests_status` (`status`), ' +
        'INDEX `IDX_refill_requests_item` (`item_id`), PRIMARY KEY (`id`), ' +
        'CONSTRAINT `FK_refill_requests_branch` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION, ' +
        'CONSTRAINT `FK_refill_requests_item` FOREIGN KEY (`item_id`) REFERENCES `inventory_items` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION' +
        ') ENGINE=InnoDB',
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('DROP TABLE `refill_requests`');
    await q.query('DROP TABLE `branch_item_levels`');
    await q.query(
      'ALTER TABLE `inventory_transfers` DROP COLUMN `total_value`',
    );
    await q.query(
      'ALTER TABLE `inventory_items` DROP COLUMN `reorder_quantity`, DROP COLUMN `reorder_level`',
    );
  }
}
