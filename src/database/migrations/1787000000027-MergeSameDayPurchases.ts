import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * From now on, buying the same item again on the same (Dhaka) day adds to
 * that day's purchase instead of making a new row — for central purchases
 * (inventory_purchases) and branches' own purchases (PURCHASE rows in
 * branch_stock_movements). This folds rows already made that way into one:
 * the earliest is kept with the summed quantity and total (notes joined), the
 * rest are deleted. Stock totals are unchanged.
 *
 * Not reversible: the separate rows are not recreated on revert.
 */
export class MergeSameDayPurchases1787000000027 implements MigrationInterface {
  name = 'MergeSameDayPurchases1787000000027';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // ── Central purchases ──
    await queryRunner.query(
      'CREATE TEMPORARY TABLE `tmp_purchase_merge` AS ' +
        'SELECT `item_id`, `unit_name`, ' +
        'DATE(DATE_ADD(`purchased_at`, INTERVAL 6 HOUR)) AS `d`, ' +
        "SUBSTRING_INDEX(GROUP_CONCAT(`id` ORDER BY `created_at`), ',', 1) AS `keep_id`, " +
        'SUM(`quantity`) AS `qty`, SUM(`total_price`) AS `total`, ' +
        "GROUP_CONCAT(`note` ORDER BY `created_at` SEPARATOR '; ') AS `notes`, " +
        'COUNT(*) AS `n` ' +
        'FROM `inventory_purchases` ' +
        'GROUP BY `item_id`, `unit_name`, `d` HAVING `n` > 1',
    );
    await queryRunner.query(
      'UPDATE `inventory_purchases` p JOIN `tmp_purchase_merge` g ON p.`id` = g.`keep_id` ' +
        'SET p.`quantity` = g.`qty`, p.`total_price` = g.`total`, p.`note` = LEFT(g.`notes`, 500)',
    );
    await queryRunner.query(
      'DELETE p FROM `inventory_purchases` p JOIN `tmp_purchase_merge` g ' +
        'ON p.`item_id` = g.`item_id` AND p.`unit_name` = g.`unit_name` ' +
        'AND DATE(DATE_ADD(p.`purchased_at`, INTERVAL 6 HOUR)) = g.`d` ' +
        'WHERE p.`id` <> g.`keep_id`',
    );
    await queryRunner.query('DROP TEMPORARY TABLE `tmp_purchase_merge`');

    // ── Branches' own purchases ──
    await queryRunner.query(
      'CREATE TEMPORARY TABLE `tmp_branch_purchase_merge` AS ' +
        'SELECT `branch_id`, `item_id`, `unit_name`, ' +
        'DATE(DATE_ADD(`occurred_at`, INTERVAL 6 HOUR)) AS `d`, ' +
        "SUBSTRING_INDEX(GROUP_CONCAT(`id` ORDER BY `created_at`), ',', 1) AS `keep_id`, " +
        'SUM(`quantity`) AS `qty`, SUM(COALESCE(`total_price`, 0)) AS `total`, ' +
        "GROUP_CONCAT(`note` ORDER BY `created_at` SEPARATOR '; ') AS `notes`, " +
        'COUNT(*) AS `n` ' +
        "FROM `branch_stock_movements` WHERE `type` = 'PURCHASE' " +
        'GROUP BY `branch_id`, `item_id`, `unit_name`, `d` HAVING `n` > 1',
    );
    await queryRunner.query(
      'UPDATE `branch_stock_movements` mv JOIN `tmp_branch_purchase_merge` g ON mv.`id` = g.`keep_id` ' +
        'SET mv.`quantity` = g.`qty`, mv.`total_price` = g.`total`, mv.`note` = LEFT(g.`notes`, 500)',
    );
    await queryRunner.query(
      'DELETE mv FROM `branch_stock_movements` mv JOIN `tmp_branch_purchase_merge` g ' +
        'ON mv.`branch_id` = g.`branch_id` AND mv.`item_id` = g.`item_id` AND mv.`unit_name` = g.`unit_name` ' +
        "AND mv.`type` = 'PURCHASE' " +
        'AND DATE(DATE_ADD(mv.`occurred_at`, INTERVAL 6 HOUR)) = g.`d` ' +
        'WHERE mv.`id` <> g.`keep_id`',
    );
    await queryRunner.query('DROP TEMPORARY TABLE `tmp_branch_purchase_merge`');
  }

  public async down(): Promise<void> {
    // Merged rows cannot be split back apart; nothing to undo.
  }
}
