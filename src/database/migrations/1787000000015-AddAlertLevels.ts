import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The alert ladder: which roles are alerted for a new order at each level, how
 * long each level waits before the next, and who gets the final escalation.
 * The Super Admin edits it on the dashboard.
 *
 * The table starts EMPTY on purpose. An empty table means the default ladder in
 * modules/settings/alert-levels.ts, which is exactly the schedule that was
 * hard-coded before (outlet staff and Manager alerted, one re-alert, then the
 * oversight roles on escalation). So running this migration changes nothing
 * until someone saves a ladder.
 */
export class AddAlertLevels1787000000015 implements MigrationInterface {
  name = 'AddAlertLevels1787000000015';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE \`alert_levels\` (
        \`level\` int NOT NULL,
        \`roles\` text NOT NULL,
        \`wait_seconds\` int NOT NULL DEFAULT 0,
        \`keep_previous_ringing\` tinyint(1) NOT NULL DEFAULT 1,
        \`updated_by\` varchar(36) NULL,
        \`updated_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (\`level\`)
      ) ENGINE=InnoDB
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE \`alert_levels\``);
  }
}
