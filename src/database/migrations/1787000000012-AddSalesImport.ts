import { MigrationInterface, QueryRunner } from 'typeorm';

const OLD_METHODS = `'CASH','BKASH','NAGAD','ROCKET','CARD','BANK','OTHER'`;
const NEW_METHODS = `'CASH','BKASH','NAGAD','ROCKET','CARD','BANK','OTHER','PLATFORM','COMPLIMENTARY'`;

/**
 * Sales import: brings old sales from another POS (ChillyPOS) into `orders`
 * so the existing reports include them.
 *
 * - `sales_import_batches`: one row per uploaded file, so a whole upload can
 *   be listed and undone.
 * - `orders.importBatchId`: which upload an order came from. Null for every
 *   order taken in TiffinBD itself.
 * - Two new payment methods: PLATFORM (paid through Foodpanda / Foodi /
 *   Pathao) and COMPLIMENTARY (free). Also added to the payment change
 *   request columns, which use the same list.
 */
export class AddSalesImport1787000000012 implements MigrationInterface {
  name = 'AddSalesImport1787000000012';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE \`sales_import_batches\` (
        \`id\` varchar(36) NOT NULL,
        \`branch_id\` varchar(36) NOT NULL,
        \`source_system\` varchar(30) NOT NULL,
        \`file_name\` varchar(255) NOT NULL,
        \`date_from\` date NOT NULL,
        \`date_to\` date NOT NULL,
        \`order_count\` int NOT NULL,
        \`total_amount\` decimal(14,2) NOT NULL,
        \`imported_by\` varchar(36) NOT NULL,
        \`created_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        INDEX \`IDX_sales_import_batches_branch\` (\`branch_id\`),
        PRIMARY KEY (\`id\`)
      ) ENGINE=InnoDB
    `);
    await queryRunner.query(
      `ALTER TABLE \`orders\` ADD \`importBatchId\` varchar(36) NULL DEFAULT NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX \`IDX_orders_importBatchId\` ON \`orders\` (\`importBatchId\`)`,
    );
    await queryRunner.query(
      `ALTER TABLE \`orders\` MODIFY \`paymentMethod\` enum(${NEW_METHODS}) NULL DEFAULT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`payment_change_requests\` MODIFY \`fromMethod\` enum(${NEW_METHODS}) NULL DEFAULT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`payment_change_requests\` MODIFY \`toMethod\` enum(${NEW_METHODS}) NULL DEFAULT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Rows using the new methods would not fit the old list, so they become OTHER.
    for (const [table, col] of [
      ['orders', 'paymentMethod'],
      ['payment_change_requests', 'fromMethod'],
      ['payment_change_requests', 'toMethod'],
    ]) {
      await queryRunner.query(
        `UPDATE \`${table}\` SET \`${col}\` = 'OTHER' WHERE \`${col}\` IN ('PLATFORM','COMPLIMENTARY')`,
      );
      await queryRunner.query(
        `ALTER TABLE \`${table}\` MODIFY \`${col}\` enum(${OLD_METHODS}) NULL DEFAULT NULL`,
      );
    }
    await queryRunner.query(
      `DROP INDEX \`IDX_orders_importBatchId\` ON \`orders\``,
    );
    await queryRunner.query(
      `ALTER TABLE \`orders\` DROP COLUMN \`importBatchId\``,
    );
    await queryRunner.query(`DROP TABLE \`sales_import_batches\``);
  }
}
