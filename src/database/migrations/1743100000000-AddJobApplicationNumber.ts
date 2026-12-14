import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddJobApplicationNumber1743100000000 implements MigrationInterface {
  name = 'AddJobApplicationNumber1743100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE job_applications
        ADD COLUMN application_number varchar(6) NULL
    `);

    const rows: Array<{ id: string }> = await queryRunner.query(
      `SELECT id FROM job_applications WHERE application_number IS NULL OR application_number = ''`,
    );
    const used = new Set<string>();
    for (const row of rows) {
      let code = '';
      for (let i = 0; i < 40; i++) {
        const candidate = String(Math.floor(100000 + Math.random() * 900000));
        if (!used.has(candidate)) {
          code = candidate;
          used.add(candidate);
          break;
        }
      }
      if (!code) {
        throw new Error(`Could not allocate application_number for ${row.id}`);
      }
      await queryRunner.query(
        `UPDATE job_applications SET application_number = ? WHERE id = ?`,
        [code, row.id],
      );
    }

    await queryRunner.query(`
      ALTER TABLE job_applications
        MODIFY COLUMN application_number varchar(6) NOT NULL,
        ADD UNIQUE INDEX IDX_job_applications_application_number (application_number)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE job_applications
        DROP INDEX IDX_job_applications_application_number,
        DROP COLUMN application_number
    `);
  }
}
