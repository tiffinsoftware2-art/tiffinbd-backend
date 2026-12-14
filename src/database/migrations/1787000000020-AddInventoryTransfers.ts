import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `inventory_transfers`: stock sent from the central inventory to an outlet
 * (branch). Central stock becomes purchases − transfers; an outlet's stock is
 * the sum of transfers to it.
 *
 * Purely additive: one new table, nothing existing is altered.
 */
export class AddInventoryTransfers1787000000020 implements MigrationInterface {
  name = 'AddInventoryTransfers1787000000020';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'CREATE TABLE `inventory_transfers` (' +
        '`id` varchar(36) NOT NULL, ' +
        '`item_id` varchar(36) NOT NULL, ' +
        '`branch_id` varchar(36) NOT NULL, ' +
        '`quantity` decimal(12,3) NOT NULL, ' +
        '`unit_name` varchar(20) NOT NULL, ' +
        '`note` varchar(500) NULL, ' +
        '`transferred_at` datetime NOT NULL, ' +
        '`created_by` varchar(36) NULL, ' +
        '`created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), ' +
        '`updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6), ' +
        'INDEX `IDX_inventory_transfers_item` (`item_id`), ' +
        'INDEX `IDX_inventory_transfers_branch` (`branch_id`), ' +
        'INDEX `IDX_inventory_transfers_transferred_at` (`transferred_at`), ' +
        'PRIMARY KEY (`id`), ' +
        'CONSTRAINT `FK_inventory_transfers_item` FOREIGN KEY (`item_id`) ' +
        'REFERENCES `inventory_items` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION, ' +
        'CONSTRAINT `FK_inventory_transfers_branch` FOREIGN KEY (`branch_id`) ' +
        'REFERENCES `branches` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION' +
        ') ENGINE=InnoDB',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE `inventory_transfers`');
  }
}
