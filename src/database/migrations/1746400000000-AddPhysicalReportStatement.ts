import { MigrationInterface, QueryRunner } from 'typeorm';

/** One verification statement for the whole case, written before the report is generated. */
export class AddPhysicalReportStatement1746400000000 implements MigrationInterface {
  name = 'AddPhysicalReportStatement1746400000000';

  private async hasColumn(queryRunner: QueryRunner): Promise<boolean> {
    const cols = await queryRunner.query(
      `SELECT COLUMN_NAME FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'physical_verifications' AND COLUMN_NAME = 'report_statement'`,
    );
    return (cols as Array<{ COLUMN_NAME: string }>).length > 0;
  }

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (!(await this.hasColumn(queryRunner))) {
      await queryRunner.query(`ALTER TABLE \`physical_verifications\` ADD COLUMN \`report_statement\` JSON NULL`);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (await this.hasColumn(queryRunner)) {
      await queryRunner.query(`ALTER TABLE \`physical_verifications\` DROP COLUMN \`report_statement\``);
    }
  }
}
