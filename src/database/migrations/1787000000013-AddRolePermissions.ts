import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Permission toggles: the Super Admin sets, per job title and page, whether
 * that page is OFF, VIEW only or EDIT.
 *
 * Only toggles that differ from the defaults in
 * common/permissions/permission-catalog.ts are stored, so an empty table
 * means today's access, unchanged.
 */
export class AddRolePermissions1787000000013 implements MigrationInterface {
  name = 'AddRolePermissions1787000000013';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE \`role_permissions\` (
        \`role\` varchar(20) NOT NULL,
        \`area\` varchar(40) NOT NULL,
        \`level\` enum('OFF','VIEW','EDIT') NOT NULL,
        \`updated_by\` varchar(36) NULL,
        \`updated_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (\`role\`, \`area\`)
      ) ENGINE=InnoDB
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE \`role_permissions\``);
  }
}
