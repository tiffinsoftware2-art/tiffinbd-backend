import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Each branch gets its own stock:
 *   branch_stock            - what a branch has on hand, per item
 *   branch_stock_movements  - every change and why (received from central,
 *                             bought by the branch, used, stock count)
 *
 * Transfers already made from central are carried over: each becomes a
 * TRANSFER_IN movement, and the branch's stock starts at their sum.
 */
export class AddBranchStock1787000000021 implements MigrationInterface {
  name = 'AddBranchStock1787000000021';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'CREATE TABLE `branch_stock` (' +
        '`id` varchar(36) NOT NULL, ' +
        '`branch_id` varchar(36) NOT NULL, ' +
        '`item_id` varchar(36) NOT NULL, ' +
        '`quantity` decimal(12,3) NOT NULL DEFAULT 0.000, ' +
        '`created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), ' +
        '`updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6), ' +
        'UNIQUE INDEX `UQ_branch_stock_branch_item` (`branch_id`, `item_id`), ' +
        'INDEX `IDX_branch_stock_item` (`item_id`), ' +
        'PRIMARY KEY (`id`), ' +
        'CONSTRAINT `FK_branch_stock_branch` FOREIGN KEY (`branch_id`) ' +
        'REFERENCES `branches` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION, ' +
        'CONSTRAINT `FK_branch_stock_item` FOREIGN KEY (`item_id`) ' +
        'REFERENCES `inventory_items` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION' +
        ') ENGINE=InnoDB',
    );
    await queryRunner.query(
      'CREATE TABLE `branch_stock_movements` (' +
        '`id` varchar(36) NOT NULL, ' +
        '`branch_id` varchar(36) NOT NULL, ' +
        '`item_id` varchar(36) NOT NULL, ' +
        '`type` varchar(20) NOT NULL, ' +
        '`quantity` decimal(12,3) NOT NULL, ' +
        '`unit_name` varchar(20) NOT NULL, ' +
        '`total_price` decimal(14,2) NULL, ' +
        '`note` varchar(500) NULL, ' +
        '`transfer_id` varchar(36) NULL, ' +
        '`occurred_at` datetime NOT NULL, ' +
        '`created_by` varchar(36) NULL, ' +
        '`created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), ' +
        'INDEX `IDX_branch_stock_movements_branch_item` (`branch_id`, `item_id`), ' +
        'INDEX `IDX_branch_stock_movements_occurred_at` (`occurred_at`), ' +
        'UNIQUE INDEX `UQ_branch_stock_movements_transfer` (`transfer_id`), ' +
        'PRIMARY KEY (`id`), ' +
        'CONSTRAINT `FK_branch_stock_movements_branch` FOREIGN KEY (`branch_id`) ' +
        'REFERENCES `branches` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION, ' +
        'CONSTRAINT `FK_branch_stock_movements_item` FOREIGN KEY (`item_id`) ' +
        'REFERENCES `inventory_items` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION, ' +
        'CONSTRAINT `FK_branch_stock_movements_transfer` FOREIGN KEY (`transfer_id`) ' +
        'REFERENCES `inventory_transfers` (`id`) ON DELETE CASCADE ON UPDATE NO ACTION' +
        ') ENGINE=InnoDB',
    );

    // Carry over transfers already made.
    await queryRunner.query(
      'INSERT INTO `branch_stock_movements` ' +
        '(`id`, `branch_id`, `item_id`, `type`, `quantity`, `unit_name`, `note`, ' +
        '`transfer_id`, `occurred_at`, `created_by`, `created_at`) ' +
        "SELECT UUID(), `branch_id`, `item_id`, 'TRANSFER_IN', `quantity`, `unit_name`, `note`, " +
        '`id`, `transferred_at`, `created_by`, `created_at` FROM `inventory_transfers`',
    );
    await queryRunner.query(
      'INSERT INTO `branch_stock` (`id`, `branch_id`, `item_id`, `quantity`) ' +
        'SELECT UUID(), `branch_id`, `item_id`, SUM(`quantity`) ' +
        'FROM `inventory_transfers` GROUP BY `branch_id`, `item_id`',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE `branch_stock_movements`');
    await queryRunner.query('DROP TABLE `branch_stock`');
  }
}
