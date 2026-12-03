import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Who may accept an escalated order, and whether a role may do so only once the
 * escalation chain has alarmed it. Stored as one more row of alert_steps
 * (stage 'ACCEPT'), with one new column for the on/off switch.
 *
 * No row is inserted: while nothing is saved the built-in default applies
 * (Manager, Business Head, Admin and Super Admin may accept from the moment of
 * escalation), so a configuration saved before this migration keeps working and
 * simply picks the default up.
 */
export class AddEscalationAccept1787000000017 implements MigrationInterface {
  name = 'AddEscalationAccept1787000000017';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE \`alert_steps\` ADD COLUMN \`only_once_alarmed\` tinyint(1) NOT NULL DEFAULT 0`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DELETE FROM \`alert_steps\` WHERE \`stage\` = 'ACCEPT'`);
    await queryRunner.query(`ALTER TABLE \`alert_steps\` DROP COLUMN \`only_once_alarmed\``);
  }
}
