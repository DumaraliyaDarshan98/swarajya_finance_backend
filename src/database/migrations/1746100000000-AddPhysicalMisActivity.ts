import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddPhysicalMisActivity1746100000000 implements MigrationInterface {
  name = 'AddPhysicalMisActivity1746100000000';

  private async hasColumn(queryRunner: QueryRunner): Promise<boolean> {
    const cols = await queryRunner.query(`
      SELECT COLUMN_NAME FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'physical_verification_mis'
        AND COLUMN_NAME = 'activity'
    `);
    return (cols as Array<{ COLUMN_NAME: string }>).length > 0;
  }

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (!(await this.hasColumn(queryRunner))) {
      await queryRunner.query(
        `ALTER TABLE \`physical_verification_mis\` ADD COLUMN \`activity\` JSON NULL`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (await this.hasColumn(queryRunner)) {
      await queryRunner.query(`ALTER TABLE \`physical_verification_mis\` DROP COLUMN \`activity\``);
    }
  }
}
