import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `core_items`: the core food items the business makes, listed on the
 * Inventory page's Core items tab. Purely additive: one new table.
 */
export class AddCoreItems1787000000023 implements MigrationInterface {
  name = 'AddCoreItems1787000000023';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'CREATE TABLE `core_items` (' +
        '`id` varchar(36) NOT NULL, ' +
        '`name` varchar(255) NOT NULL, ' +
        '`unit_id` varchar(36) NOT NULL, ' +
        '`description` varchar(500) NULL, ' +
        '`is_active` tinyint NOT NULL DEFAULT 1, ' +
        '`created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), ' +
        '`updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6), ' +
        'UNIQUE INDEX `UQ_core_items_name` (`name`), ' +
        'INDEX `IDX_core_items_unit` (`unit_id`), ' +
        'PRIMARY KEY (`id`), ' +
        'CONSTRAINT `FK_core_items_unit` FOREIGN KEY (`unit_id`) ' +
        'REFERENCES `inventory_units` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION' +
        ') ENGINE=InnoDB',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE `core_items`');
  }
}
