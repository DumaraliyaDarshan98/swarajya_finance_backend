import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddAppModuleHierarchy1745100000000 implements MigrationInterface {
  name = 'AddAppModuleHierarchy1745100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const cols = await queryRunner.query(`
      SELECT COLUMN_NAME FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_modules'
        AND COLUMN_NAME IN ('parent_code', 'is_group')
    `);
    const have = new Set((cols as Array<{ COLUMN_NAME: string }>).map((c) => c.COLUMN_NAME));
    if (!have.has('parent_code')) {
      await queryRunner.query(
        `ALTER TABLE \`app_modules\` ADD COLUMN \`parent_code\` VARCHAR(100) NULL`,
      );
    }
    if (!have.has('is_group')) {
      await queryRunner.query(
        `ALTER TABLE \`app_modules\` ADD COLUMN \`is_group\` TINYINT(1) NOT NULL DEFAULT 0`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const cols = await queryRunner.query(`
      SELECT COLUMN_NAME FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_modules'
        AND COLUMN_NAME IN ('parent_code', 'is_group')
    `);
    const have = new Set((cols as Array<{ COLUMN_NAME: string }>).map((c) => c.COLUMN_NAME));
    if (have.has('is_group')) {
      await queryRunner.query(`ALTER TABLE \`app_modules\` DROP COLUMN \`is_group\``);
    }
    if (have.has('parent_code')) {
      await queryRunner.query(`ALTER TABLE \`app_modules\` DROP COLUMN \`parent_code\``);
    }
  }
}
