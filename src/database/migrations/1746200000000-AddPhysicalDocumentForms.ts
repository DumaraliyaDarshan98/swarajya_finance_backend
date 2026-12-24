import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Form builder scopes (FIELD_VISIT / DOCUMENT), per-document-type forms, statement templates,
 * and the generated statement on each visit.
 */
export class AddPhysicalDocumentForms1746200000000 implements MigrationInterface {
  name = 'AddPhysicalDocumentForms1746200000000';

  private async hasColumn(queryRunner: QueryRunner, table: string, column: string): Promise<boolean> {
    const rows = await queryRunner.query(
      `SELECT COLUMN_NAME FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
      [table, column],
    );
    return (rows as unknown[]).length > 0;
  }

  /** Unique indexes on physical_form_templates keyed by their column list, e.g. "a,b". */
  private async uniqueIndexes(queryRunner: QueryRunner): Promise<Map<string, string>> {
    const rows = (await queryRunner.query(
      `SELECT INDEX_NAME AS name,
              GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS cols
       FROM information_schema.STATISTICS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'physical_form_templates'
         AND NON_UNIQUE = 0 AND INDEX_NAME <> 'PRIMARY'
       GROUP BY INDEX_NAME`,
    )) as { name: string; cols: string }[];
    return new Map(rows.map((r) => [r.cols, r.name]));
  }

  public async up(queryRunner: QueryRunner): Promise<void> {
    const t = 'physical_form_templates';
    if (!(await this.hasColumn(queryRunner, t, 'form_scope'))) {
      await queryRunner.query(
        `ALTER TABLE \`${t}\` ADD COLUMN \`form_scope\` VARCHAR(20) NOT NULL DEFAULT 'FIELD_VISIT'`,
      );
    }
    if (!(await this.hasColumn(queryRunner, t, 'document_type'))) {
      await queryRunner.query(
        `ALTER TABLE \`${t}\` ADD COLUMN \`document_type\` VARCHAR(100) NOT NULL DEFAULT ''`,
      );
    }
    if (!(await this.hasColumn(queryRunner, t, 'statement_template'))) {
      await queryRunner.query(`ALTER TABLE \`${t}\` ADD COLUMN \`statement_template\` TEXT NULL`);
    }

    const indexes = await this.uniqueIndexes(queryRunner);
    const oldIndex = indexes.get('physical_verification_type,verification_sub_category');
    if (oldIndex) {
      await queryRunner.query(`ALTER TABLE \`${t}\` DROP INDEX \`${oldIndex}\``);
    }
    if (![...indexes.values()].includes('uq_physical_form_scope')) {
      await queryRunner.query(
        `ALTER TABLE \`${t}\` ADD UNIQUE INDEX \`uq_physical_form_scope\`
         (\`physical_verification_type\`, \`verification_sub_category\`, \`form_scope\`, \`document_type\`)`,
      );
    }

    if (!(await this.hasColumn(queryRunner, 'physical_verification_visits', 'form_statement'))) {
      await queryRunner.query(
        `ALTER TABLE \`physical_verification_visits\` ADD COLUMN \`form_statement\` JSON NULL`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const t = 'physical_form_templates';
    if (await this.hasColumn(queryRunner, 'physical_verification_visits', 'form_statement')) {
      await queryRunner.query(`ALTER TABLE \`physical_verification_visits\` DROP COLUMN \`form_statement\``);
    }
    // Document forms cannot live under the old (type, sub) unique key.
    if (await this.hasColumn(queryRunner, t, 'form_scope')) {
      await queryRunner.query(`DELETE FROM \`${t}\` WHERE \`form_scope\` <> 'FIELD_VISIT'`);
    }
    const indexes = await this.uniqueIndexes(queryRunner);
    if ([...indexes.values()].includes('uq_physical_form_scope')) {
      await queryRunner.query(`ALTER TABLE \`${t}\` DROP INDEX \`uq_physical_form_scope\``);
    }
    if (!indexes.has('physical_verification_type,verification_sub_category')) {
      await queryRunner.query(
        `ALTER TABLE \`${t}\` ADD UNIQUE INDEX \`uq_physical_form_type_sub\`
         (\`physical_verification_type\`, \`verification_sub_category\`)`,
      );
    }
    for (const col of ['statement_template', 'document_type', 'form_scope']) {
      if (await this.hasColumn(queryRunner, t, col)) {
        await queryRunner.query(`ALTER TABLE \`${t}\` DROP COLUMN \`${col}\``);
      }
    }
  }
}
