import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Central Kitchen (D): a sub-store of central that receives raw materials
 * from central, makes final products with kitchen recipes, and sends them to
 * outlets.
 *
 *   inventory_items.kind / yield_quantity  - RAW (bought) or FINAL (made in D)
 *   kitchen_recipe_lines                   - a final product's recipe
 *   kitchen_stock                          - what D has on hand
 *   kitchen_receipts                       - central → D (raw materials)
 *   kitchen_productions (+ _inputs)        - batches made in D
 *   kitchen_transfers                      - D → outlet (final products)
 *   branch_stock_movements.kitchen_transfer_id - outlet side of a D transfer
 *
 * Additive: new tables and new columns (existing items become RAW).
 */
export class AddCentralKitchen1787000000031 implements MigrationInterface {
  name = 'AddCentralKitchen1787000000031';

  public async up(q: QueryRunner): Promise<void> {
    const ts =
      '`created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), ';
    const tsu =
      ts +
      '`updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6), ';
    const item = (name: string, onDelete = 'RESTRICT', col = 'item_id') =>
      `CONSTRAINT \`${name}\` FOREIGN KEY (\`${col}\`) REFERENCES \`inventory_items\` (\`id\`) ON DELETE ${onDelete} ON UPDATE NO ACTION`;

    await q.query(
      "ALTER TABLE `inventory_items` ADD `kind` varchar(10) NOT NULL DEFAULT 'RAW', " +
        'ADD `yield_quantity` decimal(12,3) NULL',
    );
    await q.query(
      'CREATE TABLE `kitchen_recipe_lines` (' +
        '`id` varchar(36) NOT NULL, `final_item_id` varchar(36) NOT NULL, ' +
        '`raw_item_id` varchar(36) NOT NULL, `quantity` decimal(12,3) NOT NULL, ' +
        'UNIQUE INDEX `UQ_kitchen_recipe_lines_final_raw` (`final_item_id`, `raw_item_id`), ' +
        'INDEX `IDX_kitchen_recipe_lines_raw` (`raw_item_id`), PRIMARY KEY (`id`), ' +
        item('FK_kitchen_recipe_lines_final', 'CASCADE', 'final_item_id') +
        ', ' +
        item('FK_kitchen_recipe_lines_raw', 'RESTRICT', 'raw_item_id') +
        ') ENGINE=InnoDB',
    );
    await q.query(
      'CREATE TABLE `kitchen_stock` (' +
        '`id` varchar(36) NOT NULL, `item_id` varchar(36) NOT NULL, ' +
        '`quantity` decimal(12,3) NOT NULL DEFAULT 0.000, ' +
        tsu +
        'UNIQUE INDEX `UQ_kitchen_stock_item` (`item_id`), PRIMARY KEY (`id`), ' +
        item('FK_kitchen_stock_item') +
        ') ENGINE=InnoDB',
    );
    await q.query(
      'CREATE TABLE `kitchen_receipts` (' +
        '`id` varchar(36) NOT NULL, `item_id` varchar(36) NOT NULL, ' +
        '`quantity` decimal(12,3) NOT NULL, `unit_name` varchar(20) NOT NULL, ' +
        '`note` varchar(500) NULL, `received_at` datetime NOT NULL, ' +
        '`created_by` varchar(36) NULL, ' +
        tsu +
        'INDEX `IDX_kitchen_receipts_item` (`item_id`), ' +
        'INDEX `IDX_kitchen_receipts_received_at` (`received_at`), PRIMARY KEY (`id`), ' +
        item('FK_kitchen_receipts_item') +
        ') ENGINE=InnoDB',
    );
    await q.query(
      'CREATE TABLE `kitchen_productions` (' +
        '`id` varchar(36) NOT NULL, `item_id` varchar(36) NOT NULL, ' +
        '`batches` decimal(12,3) NOT NULL, `quantity` decimal(12,3) NOT NULL, ' +
        '`unit_name` varchar(20) NOT NULL, `cost` decimal(14,2) NOT NULL, ' +
        '`note` varchar(500) NULL, `produced_at` datetime NOT NULL, ' +
        '`created_by` varchar(36) NULL, ' +
        ts +
        'INDEX `IDX_kitchen_productions_item` (`item_id`), ' +
        'INDEX `IDX_kitchen_productions_produced_at` (`produced_at`), PRIMARY KEY (`id`), ' +
        item('FK_kitchen_productions_item') +
        ') ENGINE=InnoDB',
    );
    await q.query(
      'CREATE TABLE `kitchen_production_inputs` (' +
        '`id` varchar(36) NOT NULL, `production_id` varchar(36) NOT NULL, ' +
        '`item_id` varchar(36) NOT NULL, `quantity` decimal(12,3) NOT NULL, ' +
        '`unit_name` varchar(20) NOT NULL, `cost` decimal(14,2) NOT NULL, ' +
        'INDEX `IDX_kitchen_production_inputs_production` (`production_id`), ' +
        'INDEX `IDX_kitchen_production_inputs_item` (`item_id`), PRIMARY KEY (`id`), ' +
        'CONSTRAINT `FK_kitchen_production_inputs_production` FOREIGN KEY (`production_id`) ' +
        'REFERENCES `kitchen_productions` (`id`) ON DELETE CASCADE ON UPDATE NO ACTION, ' +
        item('FK_kitchen_production_inputs_item') +
        ') ENGINE=InnoDB',
    );
    await q.query(
      'CREATE TABLE `kitchen_transfers` (' +
        '`id` varchar(36) NOT NULL, `item_id` varchar(36) NOT NULL, ' +
        '`branch_id` varchar(36) NOT NULL, `quantity` decimal(12,3) NOT NULL, ' +
        '`unit_name` varchar(20) NOT NULL, `note` varchar(500) NULL, ' +
        '`transferred_at` datetime NOT NULL, `created_by` varchar(36) NULL, ' +
        tsu +
        'INDEX `IDX_kitchen_transfers_item` (`item_id`), ' +
        'INDEX `IDX_kitchen_transfers_branch` (`branch_id`), ' +
        'INDEX `IDX_kitchen_transfers_transferred_at` (`transferred_at`), PRIMARY KEY (`id`), ' +
        item('FK_kitchen_transfers_item') +
        ', ' +
        'CONSTRAINT `FK_kitchen_transfers_branch` FOREIGN KEY (`branch_id`) ' +
        'REFERENCES `branches` (`id`) ON DELETE RESTRICT ON UPDATE NO ACTION' +
        ') ENGINE=InnoDB',
    );
    await q.query(
      'ALTER TABLE `branch_stock_movements` ADD `kitchen_transfer_id` varchar(36) NULL, ' +
        'ADD UNIQUE INDEX `UQ_branch_stock_movements_kitchen_transfer` (`kitchen_transfer_id`), ' +
        'ADD CONSTRAINT `FK_branch_stock_movements_kitchen_transfer` FOREIGN KEY (`kitchen_transfer_id`) ' +
        'REFERENCES `kitchen_transfers` (`id`) ON DELETE CASCADE ON UPDATE NO ACTION',
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(
      'ALTER TABLE `branch_stock_movements` DROP FOREIGN KEY `FK_branch_stock_movements_kitchen_transfer`, ' +
        'DROP INDEX `UQ_branch_stock_movements_kitchen_transfer`, DROP COLUMN `kitchen_transfer_id`',
    );
    for (const t of [
      'kitchen_transfers',
      'kitchen_production_inputs',
      'kitchen_productions',
      'kitchen_receipts',
      'kitchen_stock',
      'kitchen_recipe_lines',
    ])
      await q.query(`DROP TABLE \`${t}\``);
    await q.query(
      'ALTER TABLE `inventory_items` DROP COLUMN `yield_quantity`, DROP COLUMN `kind`',
    );
  }
}
