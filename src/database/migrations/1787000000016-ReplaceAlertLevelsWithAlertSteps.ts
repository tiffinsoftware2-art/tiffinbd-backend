import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Replaces the first alert-levels table (1787000000015), which modelled the
 * wrong thing: a chain of extra alarms BEFORE escalation, with escalation as one
 * last step. What is wanted is two separate stages — who rings for a new order,
 * and then an ordered chain of who is alarmed AFTER the order escalates, one
 * step at a time until it is settled.
 *
 * That table was only ever filled by saving on the dashboard page it shipped
 * with, and nothing reads it any more, so it is dropped rather than converted.
 * Like it, the new table starts EMPTY: an empty table means the built-in default
 * in modules/settings/alert-config.ts, which is exactly the old fixed behaviour,
 * so this migration changes nothing until someone saves.
 */
export class ReplaceAlertLevelsWithAlertSteps1787000000016 implements MigrationInterface {
  name = 'ReplaceAlertLevelsWithAlertSteps1787000000016';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS \`alert_levels\``);
    await queryRunner.query(`
      CREATE TABLE \`alert_steps\` (
        \`stage\` varchar(12) NOT NULL,
        \`position\` int NOT NULL,
        \`roles\` text NOT NULL,
        \`wait_seconds\` int NOT NULL DEFAULT 0,
        \`updated_by\` varchar(36) NULL,
        \`updated_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (\`stage\`, \`position\`)
      ) ENGINE=InnoDB
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS \`alert_steps\``);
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
}
