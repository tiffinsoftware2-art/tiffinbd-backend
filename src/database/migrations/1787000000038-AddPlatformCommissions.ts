import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Platform commission for the Profit page: the percentage Foodpanda, Pathao
 * and Foodi keep from each order. Starts at 0 for all three until set.
 */
export class AddPlatformCommissions1787000000038 implements MigrationInterface {
  name = 'AddPlatformCommissions1787000000038';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'CREATE TABLE `platform_commissions` (' +
        '`platform` varchar(20) NOT NULL, ' +
        '`percent` decimal(5,2) NOT NULL DEFAULT 0, ' +
        '`updatedAt` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6), ' +
        'PRIMARY KEY (`platform`)) ENGINE=InnoDB',
    );
    await queryRunner.query(
      "INSERT INTO `platform_commissions` (`platform`, `percent`) VALUES ('FOODPANDA',0),('PATHAO',0),('FOODIE',0)",
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE `platform_commissions`');
  }
}
