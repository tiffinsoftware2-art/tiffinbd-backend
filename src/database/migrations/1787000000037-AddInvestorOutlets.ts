import { MigrationInterface, QueryRunner } from 'typeorm';

/** Which outlets each investor has invested in (what their portal shows). */
export class AddInvestorOutlets1787000000037 implements MigrationInterface {
  name = 'AddInvestorOutlets1787000000037';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'CREATE TABLE `investor_outlets` (' +
        '`investor_id` varchar(36) NOT NULL, ' +
        '`branch_id` varchar(36) NOT NULL, ' +
        'PRIMARY KEY (`investor_id`, `branch_id`), ' +
        'CONSTRAINT `FK_investor_outlets_investor` FOREIGN KEY (`investor_id`) REFERENCES `investors` (`id`) ON DELETE CASCADE, ' +
        'CONSTRAINT `FK_investor_outlets_branch` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`) ON DELETE CASCADE' +
        ') ENGINE=InnoDB',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE `investor_outlets`');
  }
}
