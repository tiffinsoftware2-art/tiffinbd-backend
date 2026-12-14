import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `core_item_ingredients`: each core item's recipe — which inventory items it
 * is made from and how much of each. A core item must have at least one line
 * (enforced in CoreItemsService).
 *
 * Purely additive: one new table.
 */
export class AddCoreItemRecipes1787000000025 implements MigrationInterface {
  name = 'AddCoreItemRecipes1787000000025';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'CREATE TABLE `core_item_ingredients` (' +
        '`id` varchar(36) NOT NULL, ' +
        '`core_item_id` varchar(36) NOT NULL, ' +
        '`item_id` varchar(36) NOT NULL, ' +
        '`quantity` decimal(12,3) NOT NULL, ' +
        '`created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), ' +
        'UNIQUE INDEX `UQ_core_item_ingredients_core_item` (`core_item_id`, `item_id`), ' +
        'INDEX `IDX_core_item_ingredients_item` (`item_id`), ' +
        'PRIMARY KEY (`id`), ' +
        'CONSTRAINT `FK_core_item_ingredients_core_item` FOREIGN KEY (`core_item_id`) ' +
        'REFERENCES `core_items` (`id`) ON DELETE CASCADE ON UPDATE NO ACTION, ' +
        'CONSTRAINT `FK_core_item_ingredients_item` FOREIGN KEY (`item_id`) ' +
        'REFERENCES `inventory_items` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION' +
        ') ENGINE=InnoDB',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE `core_item_ingredients`');
  }
}
