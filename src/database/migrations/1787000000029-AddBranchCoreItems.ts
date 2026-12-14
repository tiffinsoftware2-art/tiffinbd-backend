import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `branch_core_items`: which core items each branch makes, with a minimum
 * ("low" below it). Stock status is worked out live from recipes and branch
 * stock. Purely additive: one new table.
 */
export class AddBranchCoreItems1787000000029 implements MigrationInterface {
  name = 'AddBranchCoreItems1787000000029';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'CREATE TABLE `branch_core_items` (' +
        '`id` varchar(36) NOT NULL, ' +
        '`branch_id` varchar(36) NOT NULL, ' +
        '`core_item_id` varchar(36) NOT NULL, ' +
        '`min_quantity` decimal(10,3) NOT NULL DEFAULT 10.000, ' +
        '`created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), ' +
        '`updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6), ' +
        'UNIQUE INDEX `UQ_branch_core_items_branch_core` (`branch_id`, `core_item_id`), ' +
        'INDEX `IDX_branch_core_items_core` (`core_item_id`), ' +
        'PRIMARY KEY (`id`), ' +
        'CONSTRAINT `FK_branch_core_items_branch` FOREIGN KEY (`branch_id`) ' +
        'REFERENCES `branches` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION, ' +
        'CONSTRAINT `FK_branch_core_items_core_item` FOREIGN KEY (`core_item_id`) ' +
        'REFERENCES `core_items` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION' +
        ') ENGINE=InnoDB',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE `branch_core_items`');
  }
}
