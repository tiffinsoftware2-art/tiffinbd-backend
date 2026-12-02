import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Photos for platform menu items (Foodpanda, Pathao, ...), uploaded from the
 * dashboard. Same shape as `menu_item_images`: one row per item, bytes kept
 * apart from the menu list.
 */
export class AddPlatformMenuImages1787000000014 implements MigrationInterface {
  name = 'AddPlatformMenuImages1787000000014';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE \`platform_menu_item_images\` (
        \`platform_menu_item_id\` varchar(36) NOT NULL,
        \`data\` mediumblob NOT NULL,
        \`mime_type\` varchar(50) NOT NULL,
        \`updated_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (\`platform_menu_item_id\`)
      ) ENGINE=InnoDB
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE \`platform_menu_item_images\``);
  }
}
