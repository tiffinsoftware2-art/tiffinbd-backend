import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Automatic item codes now start with T- instead of INV- (INV-0001 → T-0001).
 * Only automatic codes (INV- followed by digits) are renamed; codes typed in
 * by hand are left alone, and a code is skipped if its T- version is taken.
 */
export class RenameItemCodesToT1787000000040 implements MigrationInterface {
  name = 'RenameItemCodesToT1787000000040';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await this.swap(queryRunner, 'INV-', 'T-');
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await this.swap(queryRunner, 'T-', 'INV-');
  }

  private async swap(q: QueryRunner, from: string, to: string) {
    const rows: { id: string; code: string }[] = await q.query(
      'SELECT `id`, `code` FROM `inventory_items` WHERE `code` REGEXP ?',
      [`^${from}[0-9]+$`],
    );
    const taken = new Set(
      ((await q.query('SELECT `code` FROM `inventory_items`')) as { code: string }[])
        .map((r) => r.code.toUpperCase()),
    );
    for (const r of rows) {
      const next = to + r.code.slice(from.length);
      if (taken.has(next.toUpperCase())) continue;
      await q.query('UPDATE `inventory_items` SET `code` = ? WHERE `id` = ?', [
        next,
        r.id,
      ]);
      taken.delete(r.code.toUpperCase());
      taken.add(next.toUpperCase());
    }
  }
}
