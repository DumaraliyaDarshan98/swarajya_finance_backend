import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddClientIsActive1745200000000 implements MigrationInterface {
  name = 'AddClientIsActive1745200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const cols = await queryRunner.query(`
      SELECT COLUMN_NAME FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'clients'
        AND COLUMN_NAME = 'is_active'
    `);
    if (!(cols as Array<{ COLUMN_NAME: string }>).length) {
      await queryRunner.query(
        `ALTER TABLE \`clients\` ADD COLUMN \`is_active\` TINYINT(1) NOT NULL DEFAULT 1`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const cols = await queryRunner.query(`
      SELECT COLUMN_NAME FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'clients'
        AND COLUMN_NAME = 'is_active'
    `);
    if ((cols as Array<{ COLUMN_NAME: string }>).length) {
      await queryRunner.query(`ALTER TABLE \`clients\` DROP COLUMN \`is_active\``);
    }
  }
}
