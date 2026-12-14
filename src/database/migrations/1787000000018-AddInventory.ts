import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Central inventory: `inventory_items` (the list of things the business buys,
 * with a default quantity and price per item) and `inventory_purchases` (each
 * purchase adds its quantity to the item's stock).
 *
 * Purely additive: two new tables, nothing existing is altered.
 */
export class AddInventory1787000000018 implements MigrationInterface {
  name = 'AddInventory1787000000018';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'CREATE TABLE `inventory_items` (' +
        '`id` varchar(36) NOT NULL, ' +
        '`name` varchar(255) NOT NULL, ' +
        "`unit` varchar(20) NOT NULL DEFAULT 'pcs', " +
        '`default_quantity` decimal(12,3) NOT NULL DEFAULT 1.000, ' +
        '`default_price` decimal(10,2) NOT NULL DEFAULT 0.00, ' +
        '`is_active` tinyint NOT NULL DEFAULT 1, ' +
        '`created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), ' +
        '`updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6), ' +
        'PRIMARY KEY (`id`)) ENGINE=InnoDB',
    );
    await queryRunner.query(
      'CREATE TABLE `inventory_purchases` (' +
        '`id` varchar(36) NOT NULL, ' +
        '`item_id` varchar(36) NOT NULL, ' +
        '`quantity` decimal(12,3) NOT NULL, ' +
        '`unit_price` decimal(10,2) NOT NULL, ' +
        '`total_price` decimal(14,2) NOT NULL, ' +
        '`note` varchar(500) NULL, ' +
        '`purchased_at` datetime NOT NULL, ' +
        '`created_by` varchar(36) NULL, ' +
        '`created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), ' +
        '`updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6), ' +
        'INDEX `IDX_inventory_purchases_item` (`item_id`), ' +
        'INDEX `IDX_inventory_purchases_purchased_at` (`purchased_at`), ' +
        'PRIMARY KEY (`id`), ' +
        'CONSTRAINT `FK_inventory_purchases_item` FOREIGN KEY (`item_id`) ' +
        'REFERENCES `inventory_items` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION' +
        ') ENGINE=InnoDB',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE `inventory_purchases`');
    await queryRunner.query('DROP TABLE `inventory_items`');
  }
}
