import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * From now on, sending the same item to the same outlet on the same (Dhaka)
 * day adds to that day's transfer instead of making a new row. This folds
 * transfers already made that way into one: the earliest row is kept with the
 * summed quantity (and notes joined), the others are deleted. Their
 * branch_stock_movements rows go with them (ON DELETE CASCADE) and the kept
 * transfer's movement gets the summed quantity, so branch stock is unchanged.
 *
 * Not reversible: the separate rows are not recreated on revert.
 */
export class MergeSameDayTransfers1787000000022 implements MigrationInterface {
  name = 'MergeSameDayTransfers1787000000022';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'CREATE TEMPORARY TABLE `tmp_transfer_merge` AS ' +
        'SELECT `item_id`, `branch_id`, ' +
        'DATE(DATE_ADD(`transferred_at`, INTERVAL 6 HOUR)) AS `d`, ' +
        "SUBSTRING_INDEX(GROUP_CONCAT(`id` ORDER BY `created_at`), ',', 1) AS `keep_id`, " +
        'SUM(`quantity`) AS `total`, ' +
        "GROUP_CONCAT(`note` ORDER BY `created_at` SEPARATOR '; ') AS `notes`, " +
        'COUNT(*) AS `n` ' +
        'FROM `inventory_transfers` ' +
        'GROUP BY `item_id`, `branch_id`, `d` HAVING `n` > 1',
    );
    await queryRunner.query(
      'UPDATE `inventory_transfers` t JOIN `tmp_transfer_merge` g ON t.`id` = g.`keep_id` ' +
        'SET t.`quantity` = g.`total`, t.`note` = LEFT(g.`notes`, 500)',
    );
    await queryRunner.query(
      'UPDATE `branch_stock_movements` mv JOIN `tmp_transfer_merge` g ON mv.`transfer_id` = g.`keep_id` ' +
        'SET mv.`quantity` = g.`total`, mv.`note` = LEFT(g.`notes`, 500)',
    );
    await queryRunner.query(
      'DELETE t FROM `inventory_transfers` t JOIN `tmp_transfer_merge` g ' +
        'ON t.`item_id` = g.`item_id` AND t.`branch_id` = g.`branch_id` ' +
        'AND DATE(DATE_ADD(t.`transferred_at`, INTERVAL 6 HOUR)) = g.`d` ' +
        'WHERE t.`id` <> g.`keep_id`',
    );
    await queryRunner.query('DROP TEMPORARY TABLE `tmp_transfer_merge`');
  }

  public async down(): Promise<void> {
    // Merged rows cannot be split back apart; nothing to undo.
  }
}
