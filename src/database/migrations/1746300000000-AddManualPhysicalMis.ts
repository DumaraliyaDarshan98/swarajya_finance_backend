import { MigrationInterface, QueryRunner } from 'typeorm';

/** MIS entered directly (no physical case): case link becomes optional, details live in `manual_case`. */
export class AddManualPhysicalMis1746300000000 implements MigrationInterface {
  name = 'AddManualPhysicalMis1746300000000';

  private async hasColumn(queryRunner: QueryRunner, column: string): Promise<boolean> {
    const cols = await queryRunner.query(
      `SELECT COLUMN_NAME FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'physical_verification_mis' AND COLUMN_NAME = ?`,
      [column],
    );
    return (cols as Array<{ COLUMN_NAME: string }>).length > 0;
  }

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE \`physical_verification_mis\` MODIFY \`physical_verification_id\` VARCHAR(36) NULL`,
    );
    if (!(await this.hasColumn(queryRunner, 'manual_case'))) {
      await queryRunner.query(`ALTER TABLE \`physical_verification_mis\` ADD COLUMN \`manual_case\` JSON NULL`);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DELETE FROM \`physical_verification_mis\` WHERE \`physical_verification_id\` IS NULL`);
    if (await this.hasColumn(queryRunner, 'manual_case')) {
      await queryRunner.query(`ALTER TABLE \`physical_verification_mis\` DROP COLUMN \`manual_case\``);
    }
    await queryRunner.query(
      `ALTER TABLE \`physical_verification_mis\` MODIFY \`physical_verification_id\` VARCHAR(36) NOT NULL`,
    );
  }
}
