import { MigrationInterface, QueryRunner } from 'typeorm';

/** Field agent can move a visit to a later date; the latest date and every change are kept on the visit. */
export class AddVisitReschedule1746500000000 implements MigrationInterface {
  name = 'AddVisitReschedule1746500000000';

  private async hasColumn(queryRunner: QueryRunner, column: string): Promise<boolean> {
    const cols = await queryRunner.query(
      `SELECT COLUMN_NAME FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'physical_verification_visits' AND COLUMN_NAME = ?`,
      [column],
    );
    return (cols as Array<{ COLUMN_NAME: string }>).length > 0;
  }

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (!(await this.hasColumn(queryRunner, 'rescheduled_to'))) {
      await queryRunner.query(`ALTER TABLE \`physical_verification_visits\` ADD COLUMN \`rescheduled_to\` DATE NULL`);
    }
    if (!(await this.hasColumn(queryRunner, 'reschedule_history'))) {
      await queryRunner.query(`ALTER TABLE \`physical_verification_visits\` ADD COLUMN \`reschedule_history\` JSON NULL`);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (await this.hasColumn(queryRunner, 'reschedule_history')) {
      await queryRunner.query(`ALTER TABLE \`physical_verification_visits\` DROP COLUMN \`reschedule_history\``);
    }
    if (await this.hasColumn(queryRunner, 'rescheduled_to')) {
      await queryRunner.query(`ALTER TABLE \`physical_verification_visits\` DROP COLUMN \`rescheduled_to\``);
    }
  }
}
