import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Investor Portal logins. Separate from `users` on purpose: an investor is not
 * a staff job title (no role enum change, no alert tiers, no dashboard access).
 */
export class AddInvestors1787000000036 implements MigrationInterface {
  name = 'AddInvestors1787000000036';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'CREATE TABLE `investors` (' +
        '`id` varchar(36) NOT NULL, ' +
        '`name` varchar(100) NOT NULL, ' +
        '`username` varchar(50) NOT NULL, ' +
        '`password_hash` varchar(255) NOT NULL, ' +
        '`is_active` tinyint NOT NULL DEFAULT 1, ' +
        '`last_login_at` datetime NULL, ' +
        '`created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), ' +
        '`updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6), ' +
        'UNIQUE INDEX `UQ_investors_username` (`username`), ' +
        'PRIMARY KEY (`id`)) ENGINE=InnoDB',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE `investors`');
  }
}
